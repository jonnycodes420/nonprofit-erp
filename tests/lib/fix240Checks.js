// tests/lib/fix240Checks.js · FIX-240, §13 to §18 of tests/agent5-atlas.test.js. AN UNDO TAKES BACK ALL OF IT, AND SAYS WHAT CAN'T BE.
//
// Each case is an organization of its own: what is on file before, Steward is asked (in words, through POST /atlas) or does one
// step, Undo is pressed on the line, and every row of the organization is what it was. Then the next morning's emails run.
// §13 a journey the action started comes off; one already running stays, and gets back what it had moved.
// §14 a done step stays done; an email that had gone is named; a stop is undone for 10 minutes; a cut-off Undo is finished.
// §15 a gift marked thanked, alone, with a receipt or a tax letter since, thanked by somebody since.
// §16 every action Steward can take: done, undone, nothing differs. Again with somebody's change in between: theirs stays.
// §17 the same Undo through all three doors, and by somebody who may not do it.
// §18 a group by rule, a journey replaced since, an email going right now, a note or a zip somebody put right, the role of two actions.
// RED ON MAIN with nothing planted: §13 to §17. Planted here, one at a time:
//   · the started journey not looked for                     (§13: the next morning's email goes)
//   · keepDone left out of the way out of a journey          (§14: the step somebody did is gone)
//   · the "is it still what Steward wrote" check left out    (§16: somebody's later change is written over)
"use strict";
const O = require("../fleet/lib/org");
const { drainQueue } = require("./drainQueue");
const { dayOffset } = require("../clock");
const jwt = require("jsonwebtoken");

const SINCE = "Somebody changed this since, so it stays as it is now.";
const SKIP = /^(audit|agent_|atlas_|voice_|ai_|job_queue|events_outbox|sessions|user_sessions|write_effects|usage|org_activity|person_signals|signal|handled|.*_log$|readouts|request|deleted_records|group_sweep|stored_insights|donor_scores|donor_drift|donor_rhythm|donor_address_history|person_changes)/;   // kept or worked out again on every change, never taken back
const IGNORE = /updated_at|^edited_|^score_|^wealth_score|^capacity_tier|^geocode/;

module.exports = async function fix240({ ok, api, q, mail, atlasSaved }) {
  const E = require("../../routes/agent").routers.engine, A = await import("../../shared/agentShape.js");
  const settle = async o => { await drainQueue(q, { orgId: o }); await O.wait(1500); await drainQueue(q, { orgId: o }); };
  const TABLES = (await q(`SELECT c.table_name t FROM information_schema.columns c JOIN information_schema.tables x USING (table_schema, table_name)
     WHERE c.table_schema='public' AND c.column_name='org_id' AND x.table_type='BASE TABLE'`)).map(r => r.t).filter(t => !SKIP.test(t));
  // An open next step and its task, opened again, are the same ones: known by whose they are and what they say, with ids and the
  // moment left out. The one that was closed meanwhile is history, as the journey page's own Undo leaves it.
  const sameStep = (t, r) => (t === "threads" ? `${r.donor_id}:${r.closed_at ? "closed:" + r.id : "open:" + r.next_step_label}` : t === "tasks" && r.thread_id ? `${r.donor_id}:${Number(r.done) ? "done:" + r.id : "open:" + r.title}` : null);
  const STEP = ["donor_id", "owner_id", "assigned_to", "next_step_type", "next_step_label", "due_date", "title", "due", "type", "priority", "done", "closed_at"];
  const at = v => (typeof v === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?[+-]\d\d:\d\d$/.test(v) ? new Date(v).toISOString() : v);   // a moment, kept to the millisecond (Postgres drops the zeros at its end)
  const snap = async org => {
    const out = {};
    for (const t of TABLES) for (const { r } of await q(`SELECT to_jsonb(x) r FROM "${t}" x WHERE org_id=$1`, [org])) out[`${t}|${sameStep(t, r) || r.id || `${r.group_id || ""}:${r.donor_id || JSON.stringify(r)}`}`] = r;
    return out;
  };
  const diff = (a, b) => {
    const L = [];
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const x = a[k], y = b[k], t = k.split("|")[0], say = r => [r.name, r.note, r.title, r.label, r.next_step_label, r.template_name, r.status].filter(Boolean).join(" / ").slice(0, 160);
      if (!x && t === "journey_sends" && y.status === "skipped") continue;   // an email that will now not go
      if (!x && /closed:|done:/.test(k) && a[`${t}|${y.donor_id}:open:${y.next_step_label || y.title}`]) continue;
      if (!x) L.push(`+ ${t}: ${say(y)}`);
      else if (!y) L.push(`- ${t}: ${say(x)}`);
      else for (const c of x.id === y.id ? Object.keys(y) : STEP) if (!IGNORE.test(c) && !(t === "cultivation_plan_steps" && c === "thread_id") && JSON.stringify(at(x[c])) !== JSON.stringify(at(y[c]))) L.push(`~ ${t}.${c}: ${JSON.stringify(x[c])} -> ${JSON.stringify(y[c])}`.slice(0, 260));
    }
    return L.sort();
  };

  const brief = u => ({ status: u.status, sentence: (u.body || {}).sentence, error: (u.body || {}).error });

  // ── ONE ORGANIZATION A CASE ──
  let n = 0;
  async function fresh() {
    const id = `org_fleet_a5u${++n}`;
    const tok = await O.freshOrg(id, `Alder House ${n}`, { sql: `UPDATE orgs SET ai_enabled=false, emails_enabled=true, onboarded_at=NOW()-INTERVAL '400 days', created_at=NOW()-INTERVAL '400 days', receipt_address='1 Way',
      timezone_confirmed_at=NOW(), receipts_enabled=true, legal_name='Alder House Inc', ein='12-3456789' WHERE id=$1` });
    const c = { id, tok, ada: await O.person(tok, "Ada Lane", { email: `ada.${id}@camp.test`, address: "1 Fixture Lane", city: "Troy", state: "NY", zip: "12180" }), user: `u_${id}`, k: s => s + id };
    c.api = (m, p, b, t = tok) => api(m, p, t, b);
    c.journey = (key, name, trigger, steps, x = {}) => q(`INSERT INTO cultivation_templates (id,org_id,name,trigger_key,trigger_filters,steps,journey_enabled,ever_enabled,exclusive,priority,created_by,created_by_name)
      VALUES ($1,$2,$3,$4,$5,$6,true,true,$7,$8,'system:test','t')`, [c.k(key), id, name, trigger, JSON.stringify(x.when || {}),
      JSON.stringify(steps || [{ type: "follow_up", label: "Call them", offsetDays: 3 }, { type: "follow_up", label: "Second call", offsetDays: 20 }]), !!x.exclusive, x.priority || 20]);
    c.group = () => q(`INSERT INTO audiences (id,org_id,name,kind,segment,created_by,created_by_name) VALUES ($1,$2,'Garden friends','static','{}','system:test','t')`, [c.k("grp"), id]);
    c.event = (day = -1) => q(`INSERT INTO events (id,org_id,name,event_type,date) VALUES ($1,$2,'Spring supper','gala',$3)`, [c.k("ev"), id, dayOffset(day)]);
    c.join = (key, who = c.ada) => c.api("POST", `/journeys/${c.k(key)}/apply`, { donorIds: [who] });
    // A journey whose one step sends itself, as a person turned it on; `morning` is the run that sends it.
    c.mailJourney = async (trigger, when) => {
      await q("UPDATE donors SET auto_email=true WHERE id=$1", [c.ada]);
      await q("INSERT INTO org_mail_types (org_id,type_key,is_on,created_by,created_by_name) VALUES ($1,'journey_steps',true,'system:test','t') ON CONFLICT (org_id,type_key) DO UPDATE SET is_on=true", [id]);
      const t = (await c.api("POST", "/email-templates", { starterKey: "first_gift_welcome" })).body.template;
      await c.api("PUT", `/email-templates/${t.id}`, { subject: "Welcome to the garden", publish: true });
      await c.journey("jm", "Garden welcome", trigger, [{ type: "send", label: "Welcome note", offsetDays: 1, draft: `template:${t.id}` }], { when });
      const on = await c.api("POST", `/journeys/${c.k("jm")}/steps/0/auto`, { on: true, confirm: true });
      if (on.status > 299) throw new Error("the step was not turned on: " + JSON.stringify(on.body));
    };
    c.morning = async () => {
      const [s] = await q("SELECT MAX(send_on) AS d FROM journey_sends WHERE org_id=$1", [id]);
      const mine = () => mail.filter(m => JSON.stringify(m).includes(`ada.${id}@camp.test`)).length, was = mine();
      await c.api("POST", "/journey-sends/run", { now: `${(s && s.d) || dayOffset(1)}T14:30:00Z` });
      await O.wait(900);
      const sent = (await q("SELECT COUNT(*)::int n FROM journey_sends WHERE org_id=$1 AND status='sent'", [id]))[0].n;
      return { sent, mail: mine() - was };
    };
    c.undo = (line, t = tok) => api("POST", `/atlas/actions/${line}/undo`, t, {});
    c.snap = () => snap(id);
    await settle(id);
    return c;
  }
  // In words, through the door the screen uses. → the line it wrote.
  async function ask(c, text) {
    let r = (await atlasSaved(c.tok, { text })).body.request || {};
    if (r.status === "needs_answers") r = (await atlasSaved(c.tok, { answers: Object.fromEntries(r.questions.map(x => [x.id, x.options[0].id])) }, `/atlas/${r.id}/answer`)).body.request || {};
    await settle(c.id);
    const l = (r.lines || []).find(x => x.undoable) || {};
    if (!l.id) throw new Error(`"${text}" wrote no line with an Undo: ${JSON.stringify(r).slice(0, 400)}`);
    return { ...l, request: r.id };
  }
  // One step, exactly as Steward runs one (routes/atlas.js runStep): the same plan, the same run, the same line with its Undo.
  async function act(c, step) {
    const people = await E.agentReadPeople(c.id, { ids: [step.donorId, step.otherDonorId].filter(Boolean) }), u = jwt.decode(c.tok);
    const plan = A.compilePlan([{ citesRows: [step.donorId], ...step }], { people, reads: "your words" }), x = Math.random().toString(36).slice(2, 10), ins = "ain_" + x, memo = "vm_" + x, line = "aa_" + x;
    await q(`INSERT INTO agent_instructions (id,org_id,text,kind,status,send_authorization,persona,created_by,created_by_name) VALUES ($1,$2,'made up','task','done','draft','atlas',$3,'Fenna Fleetwood')`, [ins, c.id, c.user]);
    const out = await E.agentRunPlan(c.id, { id: ins, text: "made up", plan, authorization: A.AUTH_DRAFT, grounded: "made up" }, { userId: u.userId || u.id || c.user, auth: `Bearer ${c.tok}` });
    const s = (out.steps || [])[0] || {};
    if (!["done", "waiting"].includes(s.outcome)) throw new Error(`${step.tool} was not done: ${s.outcome} ${s.reason || out.error || ""}`);
    await q(`INSERT INTO voice_memos (id,org_id,text,source,status,ai,donor_ids,read,cards,run_ids,created_by,created_by_name) VALUES ($1,$2,'made up','atlas','done','off','[]','{"atlas":{}}','[]',$3,$4,'Fenna Fleetwood')`, [memo, c.id, JSON.stringify([out.runId]), c.user]);
    await q(`INSERT INTO atlas_actions (id,org_id,request_id,run_id,kind,state,line,waits,undoable,actor_id,actor_name,donor_id,created_by,created_by_name) VALUES ($1,$2,$3,$4,'x','done','made up',false,true,'system:atlas','Atlas',$5,$6,'Fenna Fleetwood')`, [line, c.id, memo, out.runId, step.donorId || null, c.user]);
    await settle(c.id);
    return { id: line, memo, run: out.runId, outcome: s.outcome, reason: s.reason };
  }
  // Every case at its own pace, a few at once; the lines are printed in order.
  async function all(cases, wide = 6) {
    const said = cases.map(() => []), rest = cases.map((c, i) => [c, i]);
    await Promise.all(Array.from({ length: wide }, async () => {
      for (let x; (x = rest.shift());) {
        const [[name, fn], i] = x;
        const check = (what, pass, seen) => said[i].push([`${name}: ${what}`, pass, seen]);
        await fn(check).catch(e => check(`ran to the end (${String((e && e.message) || e).slice(0, 400)})`, false, null));
      }
    }));
    for (const s of said) for (const x of s) ok(...x);
  }
  const none = d => d.length === 0;

  // ── §13 ──────────────────────────────────────────────────────────────────
  console.log("\n§13 FIX-240: a journey the action started comes off with it");
  const asked = (words, setup, more = {}) => async check => {
    const c = await fresh(); await setup(c); await settle(c.id);
    const before = await c.snap(), line = await ask(c, words), did = diff(before, await c.snap());
    check("it did something", did.length > 0, did);
    if (more.since) await more.since(c);
    const u = await c.undo(line.id); await settle(c.id);
    const left = diff(before, await c.snap());
    check("Undo leaves everything as it was", u.status === 200 && none(left), { ...brief(u), left });
    if (more.mail) { const m = await c.morning(); check("the next morning nobody is emailed", m.sent === 0 && m.mail === 0, m); }
    if (more.after) await more.after(c, check, before);
  };
  await all([
    ["§13 added to a group", asked("Add Ada Lane to the Garden friends group", async c => { await c.group(); await c.mailJourney("joined_group", { groupId: c.k("grp") }); }, { mail: true })],
    ["§13 came to an event", asked("Ada Lane came to the Spring supper", async c => { await c.event(); await c.mailJourney("attended_event", {}); }, { mail: true })],
    ["§13 put in a journey", asked("Put Ada Lane in the Spring calls journey", c => c.journey("jn", "Spring calls", "by_hand"))],
    ["§13 put in a journey that replaced an older one", asked("Put Ada Lane in the Spring calls journey", async c => {
      await c.journey("jo", "Older journey", "by_hand", [{ type: "follow_up", label: "Old call", offsetDays: 2 }], { exclusive: true, priority: 5 });
      await c.journey("jn", "Spring calls", "by_hand", null, { exclusive: true, priority: 20 }); await c.join("jo");
    }, { after: async (c, check) => { const r = await q("SELECT template_name, status FROM cultivation_plans WHERE org_id=$1", [c.id]); check("the older journey runs again", r.length === 1 && r[0].template_name === "Older journey" && r[0].status === "active", r); } })],
    ["§13 added to a group, already in another journey", asked("Add Ada Lane to the Garden friends group", async c => {
      await c.journey("jn", "Spring calls", "by_hand"); await c.join("jn"); await c.group(); await c.journey("jg", "Garden welcome", "joined_group", null, { when: { groupId: c.k("grp") } });
    })],
    ["§13 came, and was on the guest list", asked("Ada Lane came to the Spring supper", async c => {
      await c.event(); await c.journey("jm", "After the supper", "attended_event"); await c.api("POST", `/events/${c.k("ev")}/attendees`, { donorIds: [c.ada] });
    })],
    ["§13 came, and had been marked as missed", asked("Ada Lane came to the Spring supper", async c => {
      await c.event(); const a = (await c.api("POST", `/events/${c.k("ev")}/attendees`, { donorIds: [c.ada] })).body.ids[0];
      await c.api("PATCH", `/events/${c.k("ev")}/attendees/${a}`, { status: "no_show" });
    }, { after: async (c, check) => { const r = await q("SELECT status FROM milestone_drafts WHERE org_id=$1", [c.id]); check("the \"Missed you\" draft waits again", r.length === 1 && r[0].status === "pending_review", r); } })],
    ["§13 taken out of a journey", asked("Take Ada Lane out of the Spring calls journey", async c => { await c.journey("jn", "Spring calls", "by_hand"); await c.join("jn"); },
      { after: async (c, check) => { const r = (await q("SELECT status FROM cultivation_plan_steps WHERE org_id=$1 ORDER BY due_date", [c.id])).map(s => s.status); check("the next step is open and the rest wait", r.join() === "open,pending", r); } })],
    ["§13 a journey somebody else started that day stays", async check => {
      const c = await fresh(); await c.group(); await c.journey("jg", "Garden welcome", "joined_group", null, { when: { groupId: c.k("grp") } }); await settle(c.id);
      await c.join("jg");   // by hand, by a person, before Steward is asked
      const before = await c.snap(), line = await ask(c, "Add Ada Lane to the Garden friends group");
      const u = await c.undo(line.id); await settle(c.id);
      const left = diff(before, await c.snap());
      check("theirs is untouched", u.status === 200 && none(left), { ...brief(u), left });
    }],
  ]);

  // ── §14 ──────────────────────────────────────────────────────────────────
  console.log("\n§14 FIX-240: what stays, and what Undo says about it");
  const doStep = async c => {   // as a person does it: the call is logged and closes the open step
    const [s] = await q("SELECT id, thread_id FROM cultivation_plan_steps WHERE org_id=$1 AND status='open'", [c.id]);
    const [t] = await q("SELECT id FROM tasks WHERE thread_id=$1", [s.thread_id]);
    const r = await c.api("POST", `/tasks/${t.id}/complete`, { done: true }); await settle(c.id);
    if (r.status > 299) throw new Error("the step was not done: " + JSON.stringify(r.body));
    return s.id;
  };
  const CARD = [{ type: "follow_up", label: "Mail a card", offsetDays: 3 }, { type: "follow_up", label: "Second call", offsetDays: 20 }];
  const left = async c => ({ plans: await q("SELECT status FROM cultivation_plans WHERE org_id=$1", [c.id]), steps: await q("SELECT id, label, status FROM cultivation_plan_steps WHERE org_id=$1 ORDER BY due_date", [c.id]),
    open: (await q("SELECT next_step_label FROM threads WHERE org_id=$1 AND closed_at IS NULL", [c.id])).length, tasks: (await q("SELECT title FROM tasks WHERE org_id=$1 AND COALESCE(done,0)=0", [c.id])).length });
  const kept = (l, done) => l.plans.length === 1 && l.plans[0].status === "abandoned" && l.steps.length === 1 && l.steps[0].id === done && l.steps[0].status === "done" && l.open === 0 && l.tasks === 0;
  const gone1 = `Undone. The email "Welcome to the garden" had already gone to Ada, so it can't be taken back.`;
  await all([
    ["§14 a step somebody did", async check => {
      const c = await fresh(); await c.journey("jn", "Spring calls", "by_hand", CARD); const line = await ask(c, "Put Ada Lane in the Spring calls journey"), done = await doStep(c);
      const calls = await q("SELECT id FROM interactions WHERE org_id=$1 AND note LIKE 'Mail a card%'", [c.id]);
      const u = await c.undo(line.id); await settle(c.id); const l = await left(c);
      check("stays done with its record, and the rest of the journey goes", u.status === 200 && kept(l, done) && calls.length > 0 && (await q("SELECT id FROM interactions WHERE org_id=$1 AND note LIKE 'Mail a card%'", [c.id])).length === calls.length, { ...brief(u), l });
    }],
    ["§14 a step somebody did, by the journey page's own Undo", async check => {
      const c = await fresh(); await c.journey("jn", "Spring calls", "by_hand", CARD); const p = (await c.join("jn")).body.planIds; await settle(c.id); const done = await doStep(c);
      const u = await c.api("POST", `/journeys/${c.k("jn")}/apply/undo`, { planIds: p }); await settle(c.id); const l = await left(c);
      check("stays done too", u.status === 200 && kept(l, done), { ...brief(u), l });
    }],
    ["§14 taken out by somebody since", async check => {
      const c = await fresh(); await c.journey("jn", "Spring calls", "by_hand"); const line = await ask(c, "Put Ada Lane in the Spring calls journey");
      const [p] = await q("SELECT id FROM cultivation_plans WHERE org_id=$1", [c.id]); await c.api("POST", `/plans/${p.id}/stop`, {}); await settle(c.id);
      const was = await c.snap(), u = await c.undo(line.id); await settle(c.id);
      check("there is nothing left to do, and it says it worked", u.status === 200 && u.body.action.state === "undone" && none(diff(was, await c.snap())), brief(u));
    }],
    ["§14 an email that had gone", async check => {
      const c = await fresh(); await c.group(); await c.mailJourney("joined_group", { groupId: c.k("grp") });
      const line = await ask(c, "Add Ada Lane to the Garden friends group"), m = await c.morning(); await settle(c.id);
      const u = await c.undo(line.id); await settle(c.id);
      check("Undo says so, with her name", m.sent === 1 && u.status === 200 && u.body.sentence === gone1, { m, ...brief(u) });
      const notes = (await q("SELECT note FROM interactions WHERE org_id=$1", [c.id])).map(r => r.note);
      check("the email's line stays on the timeline, and she is out of the group", notes.some(x => /sent automatically/.test(x)) && !(await q("SELECT 1 FROM group_members WHERE org_id=$1", [c.id])).length, notes);
    }],
    ["§14 an email that had gone, by Undo all of it", async check => {
      const c = await fresh(); await c.group(); await c.mailJourney("joined_group", { groupId: c.k("grp") });
      const line = await ask(c, "Add Ada Lane to the Garden friends group"); await c.morning(); await settle(c.id);
      const u = await c.api("POST", `/atlas/${line.request}/undo`, {});
      check("says the same, and the request is undone", u.status === 200 && u.body.sentence === gone1 && u.body.stayed === 0 && u.body.request.status === "undone", brief(u));
    }],
    ["§14 an email that had gone, typed as \"undo that\"", async check => {
      const c = await fresh(); await c.group(); await c.mailJourney("joined_group", { groupId: c.k("grp") });
      await ask(c, "Add Ada Lane to the Garden friends group"); await c.morning(); await settle(c.id);
      const l = (((await api("POST", "/atlas", c.tok, { text: "Undo that" })).body.request || {}).lines || [])[0] || {};
      check("it is done, and says the same", l.state === "done" && l.line.includes(gone1.replace("Undone. ", "")), l);
    }],
    ["§14 two emails that had gone, after an Undo cut off partway", async check => {
      const c = await fresh(); await c.group(); await c.mailJourney("joined_group", { groupId: c.k("grp") });
      const line = await ask(c, "Add Ada Lane to the Garden friends group"); await c.morning(); await settle(c.id);
      const [s] = await q("SELECT * FROM journey_sends WHERE org_id=$1", [c.id]);
      await q("INSERT INTO journey_sends SELECT (jsonb_populate_record(s, jsonb_build_object('id', s.id || '_2', 'step_id', s.step_id || '_2', 'subject', 'See you soon'))).* FROM journey_sends s WHERE id=$1", [s.id]);
      await q(`CREATE OR REPLACE FUNCTION a5_cut() RETURNS trigger AS $f$ BEGIN IF OLD.org_id = '${c.id}' THEN RAISE EXCEPTION 'cut off'; END IF; RETURN OLD; END $f$ LANGUAGE plpgsql`);
      await q("CREATE TRIGGER a5_cut BEFORE DELETE ON group_members FOR EACH ROW EXECUTE FUNCTION a5_cut()");
      const first = await c.undo(line.id).finally(() => q("DROP TRIGGER a5_cut ON group_members"));
      check("the first press doesn't say it worked, and keeps its Undo", first.status >= 400 && (await q("SELECT state, undoable FROM atlas_actions WHERE id=$1", [line.id])).every(r => r.state === "done" && r.undoable), brief(first));
      const u = await c.undo(line.id);
      check("the second press finishes it, and says how many had gone", u.status === 200 && u.body.sentence === "Undone. 2 emails had already gone to Ada, so they can't be taken back." && !(await q("SELECT 1 FROM group_members WHERE org_id=$1", [c.id])).length, brief(u));
    }],
    ["§14 a stop more than 10 minutes old", async check => {
      const c = await fresh(); await c.journey("jn", "Spring calls", "by_hand"); await c.join("jn"); const line = await ask(c, "Take Ada Lane out of the Spring calls journey");
      await q("UPDATE cultivation_plans SET closed_at=NOW()-INTERVAL '20 minutes' WHERE org_id=$1", [c.id]);
      const was = await c.snap(), u = await c.undo(line.id), all = await c.api("POST", `/atlas/${line.request}/undo`, {}); await settle(c.id);
      const said = "That couldn't be undone. A stop can be undone for 10 minutes. Start the journey again instead.";
      check("is not undone, and Undo says so", u.status === 409 && u.body.sentence === said && none(diff(was, await c.snap())), brief(u));
      check("Undo all of it never says a stop is on file", all.body.stayed === 1 && all.body.sentence === said, brief(all));
      check("the line keeps its tick and its Undo", (await q("SELECT state, undoable FROM atlas_actions WHERE id=$1", [line.id])).every(r => r.state === "done" && r.undoable), null);
    }],
  ]);

  // ── §15 ──────────────────────────────────────────────────────────────────
  console.log("\n§15 FIX-240: a gift marked thanked");
  // The same history on two gifts of two people: Steward's Undo on one, the profile's "Mark not thanked" on the other.
  const thanked = since => async check => {
    const c = await fresh(), state = async (g, who) => ({ gift: (await q("SELECT thanked_at, acknowledgement_sent, acknowledged_by, acknowledged_via, acknowledgement_sent_at IS NOT NULL AS at FROM gifts WHERE id=$1", [g]))[0],
      steps: await q("SELECT next_step_label, closed_at IS NULL AS open FROM threads WHERE donor_id=$1 ORDER BY 1,2", [who]), tasks: await q("SELECT title, done FROM tasks WHERE donor_id=$1 ORDER BY 1,2", [who]),
      drafts: await q("SELECT sent_at IS NOT NULL AS sent, skipped_at IS NOT NULL AS skipped FROM thank_you_drafts WHERE donor_id=$1", [who]), receipts: (await q("SELECT 1 FROM receipts WHERE gift_id=$1", [g]).catch(() => [])).length });
    const twin = await O.person(c.tok, "Ada Lane-Twin", { address: "2 Fixture Lane", city: "Troy", state: "NY", zip: "12180" }), by = {};
    for (const who of [c.ada, twin]) {
      const g = by[who] = await O.give(c.tok, who, { amount: 120, date: dayOffset(-2), paymentMethod: "Check" }); await settle(c.id);
      by[who + "line"] = await act(c, { tool: "mark_gift_thanked", donorId: who, giftId: g, method: "phone", citesRows: [who, g] });
      if (since) await since(c, g, who);
    }
    const u = await c.undo(by[c.ada + "line"].id); await c.api("POST", `/gifts/${by[twin]}/not-thanked`, {}); await settle(c.id);
    const mine = await state(by[c.ada], c.ada), theirs = await state(by[twin], twin), T = require("../../shared/numbers/thanks");
    const [r] = await q(`SELECT ${T.AWAITING("g")} AS waits FROM gifts g WHERE id=$1`, [by[c.ada]]);
    check("waits to be thanked, exactly as after \"Mark not thanked\"", u.status === 200 && r.waits === true && JSON.stringify(mine) === JSON.stringify(theirs), { ...brief(u), mine, theirs });
  };
  const taxLetter = async (c, g, who) => {
    const camp = (await c.api("POST", "/campaigns", { name: `Appeal ${who}`, goal: 1000 })).body, id = camp.id || camp.campaign.id;
    await q("UPDATE gifts SET campaign_id=$2 WHERE id=$1", [g, id]);
    const r = await c.api("POST", "/letters/giving/mark", { campaignId: id, thankYou: false });
    if (r.status > 299) throw new Error("the tax letter was not marked: " + JSON.stringify(r.body));
  };
  await all([
    ["§15 alone", thanked(null)],
    ["§15 a receipt since", thanked((c, g) => c.api("POST", `/gifts/${g}/receipt`, { send: false }))],
    ["§15 a tax letter since", thanked(taxLetter)],
    ["§15 thanked another way by somebody since", async check => {
      const c = await fresh(), g = await O.give(c.tok, c.ada, { amount: 120, date: dayOffset(-2), paymentMethod: "Check" }); await settle(c.id);
      const line = await act(c, { tool: "mark_gift_thanked", donorId: c.ada, giftId: g, method: "phone", citesRows: [c.ada, g] });
      await c.api("POST", `/gifts/${g}/not-thanked`, {}); await c.api("POST", "/acknowledgments/mark", { giftIds: [g], via: "letter" }); await settle(c.id);
      const was = await c.snap(), u = await c.undo(line.id); await settle(c.id);
      check("theirs stays, and Undo says so", u.status === 409 && /somebody recorded a different thank-you since/i.test(u.body.sentence || "") && none(diff(was, await c.snap())), { ...brief(u), left: diff(was, await c.snap()) });
    }],
  ]);

  // ── §16 ──────────────────────────────────────────────────────────────────
  console.log("\n§16 FIX-240: every action Steward can take");
  const slot = async c => {
    await q(`INSERT INTO volunteer_opportunities (id,org_id,name,slug,created_by,created_by_name) VALUES ($1,$2,'Clean-up',$1,'system:test','t')`, [c.k("vop"), c.id]);
    await q(`INSERT INTO volunteer_slots (id,org_id,opportunity_id,date,start_time,end_time,capacity,published,created_by,created_by_name) VALUES ($1,$2,$3,$4,'09:00','12:00',1,true,'system:test','t')`, [c.k("vsl"), c.id, c.k("vop"), dayOffset(0)]);
  };
  const row = async (sql, ...a) => (await q(sql, a))[0] || {};
  const fine = async p => { const r = await p; if (r.status > 299) throw new Error("the change in between was refused: " + JSON.stringify(r.body).slice(0, 200)); };
  const threadOf = c => row("SELECT id FROM threads WHERE org_id=$1 AND closed_at IS NULL", c.id).then(r => r.id);
  // tool → { setup, step, since: what somebody does before Undo, says: what Undo answers then (default: SINCE), works: Undo still works and their part stays }
  const CASES = {
    draft_note: { step: { subject: "Thank you", body: "Dear Ada,\n\nThank you for coming.", purpose: "check_in" }, since: async c => fine(c.api("POST", `/agent/waiting/agent_draft/${(await row("SELECT id FROM agent_drafts WHERE org_id=$1", c.id)).id}/approve`, {})) },
    create_task: { step: { title: "Call Ada about roses", due: dayOffset(5) }, since: async c => fine(c.api("PUT", `/threads/${await threadOf(c)}`, { label: "Call Ada about tulips" })) },
    open_thread: { step: { label: "Call Ada", due: dayOffset(4) }, since: async c => fine(c.api("PUT", `/threads/${await threadOf(c)}`, { label: "Write to Ada" })) },
    log_note: { step: { note: "Likes roses" }, since: async c => fine(c.api("PUT", `/interactions/${(await row("SELECT id FROM interactions WHERE org_id=$1 AND note='Likes roses'", c.id)).id}`, { note: "Likes tulips" })) },
    set_stage: { setup: c => c.journey("jn", "Moved on", "stage_change"), step: { stage: "solicit" }, since: c => fine(c.api("PATCH", `/donors/${c.ada}/stage`, { stage: "steward" })) },
    add_tag: { setup: c => q(`UPDATE donors SET tags='["Choir"]' WHERE id=$1`, [c.ada]), step: { tag: "Gardener" }, since: c => q(`UPDATE donors SET tags='["Choir","Gardener","Board"]' WHERE id=$1`, [c.ada]),
      works: async c => JSON.stringify(await row("SELECT tags FROM donors WHERE id=$1", c.ada)).replace(/\\/g, "") },
    mark_volunteer: { step: {}, since: c => fine(c.api("POST", `/donors/${c.ada}/volunteer-hours`, { date: dayOffset(-1), hours: "2", minutes: "0" })), says: /volunteer/i },
    note_volunteer: { setup: c => q(`UPDATE donors SET person_types='["donor","volunteer"]' WHERE id=$1`, [c.ada]), step: { note: "Prefers mornings", kind: "availability" }, since: null },
    update_contact: { setup: c => q("UPDATE donors SET email='old@camp.test', address='1 Old Rd', city='Troy' WHERE id=$1", [c.ada]), step: { email: "new@camp.test", address: "9 New Rd" }, since: c => fine(c.api("PATCH", `/donors/${c.ada}/contact`, { email: "corrected@camp.test" })) },
    set_owner: { setup: c => q("UPDATE donors SET assigned_to=$2, assigned_to_name='Oren Desk', assigned_by=$2, assigned_by_name='Oren Desk', assigned_at=NOW()-INTERVAL '9 days' WHERE id=$1", [c.ada, c.staffId]), step: c => ({ ownerUserId: c.user }),
      since: c => fine(c.api("PATCH", `/donors/${c.ada}/assign`, { assignedTo: null })) },
    add_to_group: { setup: c => c.group(), step: c => ({ groupId: c.k("grp") }), since: async c => { await c.api("POST", `/groups/${c.k("grp")}/members/remove`, { donorIds: [c.ada] }); await fine(c.api("POST", `/groups/${c.k("grp")}/members`, { donorIds: [c.ada] })); } },
    remove_from_group: { setup: async c => { await c.group(); await c.api("POST", `/groups/${c.k("grp")}/members`, { donorIds: [c.ada] }); await q("UPDATE group_members SET added_at = date_trunc('minute', added_at) + interval '1.060556 seconds' WHERE donor_id=$1", [c.ada]); }, step: c => ({ groupId: c.k("grp") }), since: c => q("UPDATE audiences SET kind='dynamic' WHERE id=$1", [c.k("grp")]), says: /rule/ },
    add_to_household: { setup: async c => { const e = await O.person(c.tok, "Bo Lane"), f = await O.person(c.tok, "Cy Lane"), h = (await c.api("POST", "/households", { name: "Lane household", memberIds: [e, f], primaryDonorId: e })).body; c.home = h.id || h.household.id; c.others = [e, f]; },
      step: c => ({ householdId: c.home }), since: c => fine(c.api("PUT", `/households/${c.home}`, { memberIds: [...c.others, c.ada], primaryDonorId: c.ada })), says: /main person/ },
    log_conversation: { step: { kind: "call", note: "Called about the garden", date: dayOffset(0) }, since: async c => fine(c.api("PUT", `/interactions/${(await row("SELECT id FROM interactions WHERE org_id=$1 AND type='call'", c.id)).id}`, { note: "Called about the pond" })) },
    set_next_step: { setup: c => c.api("POST", `/donors/${c.ada}/threads`, { label: "Write to Ada", due: dayOffset(2) }), step: { label: "Call Ada", due: dayOffset(4) }, since: async c => fine(c.api("PUT", `/threads/${await threadOf(c)}`, { label: "Visit Ada" })) },
    make_volunteer: { setup: c => c.journey("jn", "New volunteer", "new_volunteer"), step: { hoursPerWeek: 3 }, since: c => fine(c.api("PATCH", `/donors/${c.ada}/volunteer-record`, { hoursPerWeek: 6 })) },
    sign_up_shift: { setup: slot, step: c => ({ slotId: c.k("vsl") }), since: async c => fine(c.api("POST", "/volunteer-hub/checkin", { signupId: (await row("SELECT id FROM volunteer_signups WHERE org_id=$1", c.id)).id })), says: /checked in/ },
    log_hours: { setup: c => c.journey("jn", "Twenty-five hours", "volunteer_hours", null, { when: { hours: 25 } }).then(() => c.api("POST", `/donors/${c.ada}/volunteer-hours`, { date: dayOffset(-9), hours: "15", minutes: "0" })), step: { hours: 12, date: dayOffset(-1) },
      since: async c => fine(c.api("PATCH", `/volunteer-shifts/${(await row("SELECT id FROM volunteer_shifts WHERE org_id=$1 AND hours=12", c.id)).id}`, { hours: "10", minutes: "0" })) },
    start_journey: { setup: c => c.journey("jn", "Spring calls", "by_hand"), step: c => ({ journeyId: c.k("jn") }), since: null },          // §14: a step done since
    stop_journey: { setup: async c => { await c.journey("jn", "Spring calls", "by_hand"); await c.join("jn"); }, step: c => ({ journeyId: c.k("jn") }), since: null },   // §14: too late
    register_event: { setup: c => c.event(0), step: c => ({ eventId: c.k("ev") }), since: async c => fine(c.api("POST", `/events/${c.k("ev")}/check-in`, { attendeeId: (await row("SELECT id FROM event_attendees WHERE org_id=$1", c.id)).id })), says: /checked in/ },
    mark_attended: { setup: async c => { await c.event(); await c.journey("jn", "After the supper", "attended_event"); }, step: c => ({ eventId: c.k("ev") }),
      since: async c => fine(c.api("PATCH", `/events/${c.k("ev")}/attendees/${(await row("SELECT id FROM event_attendees WHERE org_id=$1", c.id)).id}`, { vip: true, notes: "Sat with the board" })), says: /guest list/ },
    mark_gift_thanked: { setup: async c => { c.g = await O.give(c.tok, c.ada, { amount: 120, date: dayOffset(-2), paymentMethod: "Check" }); }, step: c => ({ giftId: c.g, method: "phone", citesRows: [c.ada, c.g] }), since: null },   // §15
    propose_merge: { setup: async c => { c.other = await O.person(c.tok, "Ada Layne"); }, step: c => ({ otherDonorId: c.other, citesRows: [c.ada, c.other] }), since: null },
  };
  // What a second row in the trash or a reopened calendar line would add is not the person's (SKIP). A thread Undo opens again is the same thread.
  const colleague = async c => { c.staffId = c.k("us"); await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) SELECT $1,org_id,$2,password_hash,'Oren Desk','coordinator' FROM users WHERE id=$3`, [c.staffId, `staff.${c.id}@fleet.test`, c.user]); };
  const start = async (tool, k) => {
    const c = await fresh(); await colleague(c); if (k.setup) await k.setup(c); await settle(c.id);
    const before = await c.snap(), line = await act(c, { tool, donorId: c.ada, ...(typeof k.step === "function" ? k.step(c) : k.step) });
    return { c, before, line };
  };
  const ACTIONS = E.AGENT_RUNNABLE || A.PLANNABLE.filter(t => CASES[t]), WAYS = require("../../server/atlas/undo").WAYS || {};
  ok("§16 every action has a way back named in server/atlas/undo.js", ACTIONS.length >= 22 && ACTIONS.every(t => WAYS[t]), ACTIONS.filter(t => !WAYS[t]));
  ok("§16 and a case here", ACTIONS.every(t => CASES[t]), ACTIONS.filter(t => !CASES[t]));
  await all([
    ...Object.entries(CASES).map(([tool, k]) => [`§16 ${tool}`, async check => {
      const { c, before, line } = await start(tool, k), did = diff(before, await c.snap());
      const u = await c.undo(line.id); await settle(c.id);
      const l = diff(before, await c.snap());
      check("done, undone, and nothing differs", did.length > 0 && u.status === 200 && none(l), { did, ...brief(u), left: l });
    }]),
    ...Object.entries(CASES).filter(([, k]) => k.since).map(([tool, k]) => [`§16 ${tool}, changed by somebody since`, async check => {
      const { c, line } = await start(tool, k); await k.since(c); await settle(c.id);
      const was = await c.snap(), u = await c.undo(line.id); await settle(c.id);
      if (k.works) { const now = await k.works(c); return check("Steward's part goes and theirs stays", u.status === 200 && now.includes('["Choir","Board"]'), { ...brief(u), now }); }
      const l = diff(was, await c.snap()), said = u.body.sentence || "";
      check("theirs stays, and Undo says so", u.status === 409 && none(l) && (k.says ? k.says.test(said) : said.includes(SINCE)), { said, left: l });
    }]),
  ]);

  // ── §17 ──────────────────────────────────────────────────────────────────
  console.log("\n§17 FIX-240: one way back, for all three doors");
  const doors = {
    "the line": (c, l) => c.undo(l.id),
    "an agent write": async (c, l) => { let r; for (const w of await q("SELECT id FROM agent_writes WHERE run_id=$1 ORDER BY created_at DESC", [l.run])) { r = await c.api("POST", `/agent/writes/${w.id}/undo`, {}); if (r.status > 299) return r; } return r; },
    "a voice memo": (c, l) => c.api("POST", `/voice/memos/${l.memo}/undo`, {}),
  };
  await all([
    ...Object.entries(doors).map(([door, press]) => [`§17 ${door}`, async check => {
      const { c, before, line } = await start("add_to_group", { setup: async c => { await c.group(); await c.mailJourney("joined_group", { groupId: c.k("grp") }); }, step: c => ({ groupId: c.k("grp") }) });
      const u = await press(c, line); await settle(c.id); const l = diff(before, await c.snap()), m = await c.morning();
      check("takes back the group and the journey it started", u.status === 200 && none(l) && m.sent === 0, { ...brief(u), l, m });
    }]),
    ...Object.entries(doors).map(([door, press]) => [`§17 ${door}, a stop from an hour ago`, async check => {
      const { c, line } = await start("stop_journey", CASES.stop_journey); await q("UPDATE cultivation_plans SET closed_at=NOW()-INTERVAL '1 hour' WHERE org_id=$1", [c.id]);
      const u = await press(c, line);
      check("says why it stays", /A stop can be undone for 10 minutes\. Start the journey again instead\./.test(u.body.sentence || ""), brief(u));
    }]),
    ["§17 an agent write that belongs to no run", async check => {
      const { c, line } = await start("add_to_group", CASES.add_to_group), [w] = await q("UPDATE agent_writes SET run_id=NULL WHERE run_id=$1 RETURNING id, entity_id", [line.run]), [g, d] = w.entity_id.split(":");
      const u = await c.api("POST", `/agent/writes/${w.id}/undo`, {}), still = await q("SELECT 1 FROM group_members WHERE group_id=$1 AND donor_id=$2", [g, d]);
      check("comes off too, and is never said to when it didn't", u.status === 200 && !still.length, { ...brief(u), still: still.length });
    }],
    ["§17 a colleague who may not change an owner", async check => {
      const { c, line } = await start("set_owner", CASES.set_owner), t = await require("../helpers").login(`staff.${c.id}@fleet.test`, O.PASSWORD), was = await c.snap();
      const u = await c.undo(line.id, t); await settle(c.id);
      check("may not by Undo either", !!t && u.status >= 400 && none(diff(was, await c.snap())), brief(u));
    }],
  ]);

  // ── §18 ──────────────────────────────────────────────────────────────────
  console.log("\n§18 FIX-240: what the separate review found");
  const hourly = async c => { await c.api("POST", "/journeys/run-sweep", {}); await settle(c.id); };
  const ruled = async (c, rules) => {
    await q("INSERT INTO audiences (id,org_id,name,kind,rules,segment,created_by,created_by_name) VALUES ($1,$2,'By rule','dynamic',$3,'{}','system:test','t')", [c.k("rg"), c.id, JSON.stringify(rules)]);
    await c.mailJourney("joined_group", { groupId: c.k("rg") }); await hourly(c);
  };
  const inIt = async (c, key) => (await q("SELECT 1 FROM cultivation_plans WHERE org_id=$1 AND template_id=$2 AND status='active'", [c.id, c.k(key)])).length;
  // Two rows of one action a tenth of a millisecond apart, their ids the other way round: a JavaScript Date can't tell which came first.
  const oneMoment = c => q(`UPDATE agent_writes w SET created_at = date_trunc('milliseconds', (SELECT MIN(x.created_at) FROM agent_writes x WHERE x.run_id=w.run_id)) + CASE entity_table WHEN 'donors' THEN interval '100 microseconds' ELSE interval '200 microseconds' END,
      id = CASE entity_table WHEN 'donors' THEN 'z' ELSE 'a' END || w.id WHERE org_id=$1 AND tool='make_volunteer'`, [c.id]);
  const RULED = { mark_volunteer: [{ role: "volunteer" }, {}], set_stage: [{ stage: "solicit" }, { stage: "solicit" }], update_contact: [{ city: "Utica" }, { city: "Utica" }],
    add_tag: [{ where: JSON.stringify({ join: "and", conditions: [{ field: "tags", op: "is", value: "Gardener" }] }) }, { tag: "Gardener" }] };
  await all([
    ...Object.entries(RULED).map(([tool, [rules, step]]) => [`§18 a group by rule, ${tool}`, async check => {
      const c = await fresh(); await ruled(c, rules);
      const before = await c.snap(), line = await act(c, { tool, donorId: c.ada, ...step }); await hourly(c);
      const started = await inIt(c, "jm"), u = await c.undo(line.id); await settle(c.id);
      const l = diff(before, await c.snap()), m = await c.morning();
      check("the journey the hourly look started comes off, and nobody is emailed", started === 1 && u.status === 200 && none(l) && m.sent === 0 && m.mail === 0, { started, ...brief(u), l, m });
    }]),
    ["§18 a group by rule, and they are in it for another reason too", async check => {
      const c = await fresh(); await ruled(c, { where: JSON.stringify({ join: "or", conditions: ["Gardener", "Friend"].map(value => ({ field: "tags", op: "is", value })) }) });
      const line = await act(c, { tool: "add_tag", donorId: c.ada, tag: "Gardener" }); await hourly(c); await q("UPDATE donors SET tags='[\"Gardener\",\"Friend\"]' WHERE id=$1", [c.ada]);
      const started = await inIt(c, "jm"), u = await c.undo(line.id); await settle(c.id);
      check("the journey stays", started === 1 && u.status === 200 && await inIt(c, "jm") === 1, { started, ...brief(u) });
    }],
    ["§18 a group by rule, its email gone already", async check => {
      const c = await fresh(); await ruled(c, { city: "Utica" });
      const line = await act(c, { tool: "update_contact", donorId: c.ada, city: "Utica" }); await hourly(c); await c.morning(); await settle(c.id);
      const u = await c.undo(line.id);
      check("Undo names the email", u.status === 200 && /had already gone to Ada/.test(u.body.sentence || ""), brief(u));
    }],
    ...[["by hand", "start_journey"], ["by a group", "add_to_group"]].map(([how, tool]) => [`§18 replaced since by somebody's journey, started ${how}`, async check => {
      const c = await fresh(); await c.group(); await c.journey("jo", "Older", "by_hand", null, { exclusive: true, priority: 2 }); await c.join("jo");
      await c.mailJourney(tool === "start_journey" ? "by_hand" : "joined_group", tool === "start_journey" ? {} : { groupId: c.k("grp") });
      await q("UPDATE cultivation_templates SET exclusive=true, priority=5 WHERE id=$1", [c.k("jm")]); await c.journey("jh", "Theirs", "by_hand", null, { exclusive: true, priority: 50 }); await settle(c.id);
      const before = await c.snap(), line = await act(c, { tool, donorId: c.ada, ...(tool === "start_journey" ? { journeyId: c.k("jm") } : { groupId: c.k("grp") }) });
      const j = await c.join("jh"); await settle(c.id); const u = await c.undo(line.id); await settle(c.id);
      const mid = [await inIt(c, "jo"), await inIt(c, "jm"), await inIt(c, "jh")];
      const x = await c.api("POST", `/journeys/${c.k("jh")}/apply/undo`, { planIds: j.body.planIds }); await settle(c.id);
      const l = diff(before, await c.snap()), m = await c.morning();
      check("stays off when theirs is undone too, and the one before it runs again", u.status === 200 && mid.join() === "0,0,1" && x.status === 200 && none(l) && m.sent === 0, { ...brief(u), mid, x: x.status, l, m });
    }]),
    ...[["make_volunteer", "log_hours", "oldest"], ["sign_up_shift", "log_hours", "oldest"], ["add_tag", "add_tag", "oldest"], ["add_tag", "add_tag", "newest"]].map(([one, two, first]) => [`§18 a group by rule that two of Steward's own hold them in, ${one} then ${two}, undone ${first} first`, async check => {
      const c = await fresh(), tags = ["Gardener", "Friend"]; for (const t of [one, two]) if (t === "sign_up_shift") await CASES[t].setup(c);
      await ruled(c, one === "add_tag" ? { where: JSON.stringify({ join: "or", conditions: tags.map(value => ({ field: "tags", op: "is", value })) }) } : { role: "volunteer" });
      const step = t => ({ tool: t, donorId: c.ada, ...(t === "add_tag" ? { tag: tags.shift() } : typeof CASES[t].step === "function" ? CASES[t].step(c) : CASES[t].step) });
      const before = await c.snap(), lines = [await act(c, step(one))];
      await hourly(c); const started = await inIt(c, "jm"); lines.push(await act(c, step(two))); if (first === "newest") lines.reverse();
      const u = await c.undo(lines[0].id); await settle(c.id); const mid = await inIt(c, "jm"), v = await c.undo(lines[1].id); await settle(c.id);
      const l = diff(before, await c.snap()), m = await c.morning();
      check("stays after the first, comes off with the second, and nobody is emailed", started === 1 && mid === 1 && u.status === 200 && v.status === 200 && none(l) && m.mail === 0, { started, mid, u: brief(u), v: brief(v), l, m });
    }]),
    ["§18 a group by rule that somebody's own tag held them in, then took off", async check => {
      const c = await fresh(); await ruled(c, { where: JSON.stringify({ join: "or", conditions: ["Gardener", "Friend"].map(value => ({ field: "tags", op: "is", value })) }) });
      const a = await act(c, { tool: "add_tag", donorId: c.ada, tag: "Gardener" }); await hourly(c); await q("UPDATE donors SET tags='[\"Gardener\",\"Friend\"]' WHERE id=$1", [c.ada]); await c.undo(a.id);
      await q("UPDATE donors SET tags='[]' WHERE id=$1", [c.ada]); const b = await act(c, { tool: "set_stage", donorId: c.ada, stage: "solicit" }), u = await c.undo(b.id); await settle(c.id);
      check("undoing something else leaves that journey alone", u.status === 200 && await inIt(c, "jm") === 1, brief(u));
    }],
    ["§18 two of Steward's own, one journey replacing the other, undone newest first", async check => {
      const c = await fresh(); await c.group(); await c.journey("ja", "Group calls", "joined_group", null, { when: { groupId: c.k("grp") }, exclusive: true, priority: 20 }); await c.journey("jb", "Hand calls", "by_hand", null, { exclusive: true, priority: 50 }); await settle(c.id);
      const before = await c.snap(), one = await act(c, { tool: "add_to_group", donorId: c.ada, groupId: c.k("grp") }), two = await act(c, { tool: "start_journey", donorId: c.ada, journeyId: c.k("jb") }), u = await c.undo(two.id); await settle(c.id);
      const back = await inIt(c, "ja"), v = await c.undo(one.id); await settle(c.id); const l = diff(before, await c.snap());
      check("the first runs again, then nothing of either is left", back === 1 && u.status === 200 && v.status === 200 && none(l), { u: brief(u), v: brief(v), back, l });
    }],
    ["§18 an email on its way at that second", async check => {
      const c = await fresh(); await c.group(); await c.mailJourney("joined_group", { groupId: c.k("grp") });
      const line = await act(c, { tool: "add_to_group", donorId: c.ada, groupId: c.k("grp") }); await q("UPDATE journey_sends SET status='claimed', updated_at=NOW() WHERE org_id=$1", [c.id]);
      const u = await c.undo(line.id);
      check("Undo says it is going", u.status === 200 && (u.body.sentence || "").includes("An email is going to Ada right now, so it can't be taken back."), brief(u));
    }],
    ...[["a note", "UPDATE volunteer_signups SET note='Brings the van' WHERE org_id=$1"], ["another role", "UPDATE volunteer_signups SET role_id=(SELECT r.id FROM volunteer_slot_roles r WHERE r.org_id=$1 AND r.id IS DISTINCT FROM volunteer_signups.role_id LIMIT 1) WHERE org_id=$1"]].map(([what, sql]) => [`§18 a shift with ${what} since`, async check => {
      const c = await fresh(); await CASES.sign_up_shift.setup(c); if (what !== "a note") await q("INSERT INTO volunteer_slot_roles (id,org_id,slot_id,name,needed) SELECT r||id, org_id, id, r, 1 FROM volunteer_slots, unnest(ARRAY['Driver','Greeter']) r WHERE org_id=$1", [c.id]);
      const line = await act(c, { tool: "sign_up_shift", donorId: c.ada, ...CASES.sign_up_shift.step(c) }); await q(sql, [c.id]); const was = await c.snap(), u = await c.undo(line.id); await settle(c.id);
      check("stays, and Undo says so", u.status === 409 && (u.body.sentence || "").includes(SINCE) && none(diff(was, await c.snap())), brief(u));
    }]),
    ["§18 a zip corrected since", async check => {
      const c = await fresh(), line = await act(c, { tool: "update_contact", donorId: c.ada, zip: "2139" }); await q("UPDATE donors SET zip='02139' WHERE id=$1", [c.ada]);
      const u = await c.undo(line.id), [d] = await q("SELECT zip FROM donors WHERE id=$1", [c.ada]);
      check("stays, and Undo says so", u.status === 409 && d.zip === "02139", { ...brief(u), d });
    }],
    ["§18 the two rows of one action written in the same millisecond", async check => {
      const c = await fresh(), before = await c.snap(), line = await act(c, { tool: "make_volunteer", donorId: c.ada }); await oneMoment(c); const u = await c.undo(line.id); await settle(c.id); const l = diff(before, await c.snap());
      check("come off together, in the order they were written", u.status === 200 && none(l), { ...brief(u), l });
    }],
    ...[["log_hours", "sign_up_shift"], ["sign_up_shift", "log_hours"], ["make_volunteer", "log_hours"], ["log_hours", "make_volunteer"]].map(([one, two]) => [`§18 ${one}, then ${two}, undone oldest first`, async check => {
      const c = await fresh(); for (const t of [one, two]) if (t !== "log_hours" && CASES[t].setup) await CASES[t].setup(c); await settle(c.id);
      const step = t => ({ tool: t, donorId: c.ada, ...(typeof CASES[t].step === "function" ? CASES[t].step(c) : CASES[t].step) });
      const before = await c.snap(), a = await act(c, step(one)), b = await act(c, step(two)); await oneMoment(c); const u = await c.undo(a.id), v = await c.undo(b.id); await settle(c.id);
      const l = diff(before, await c.snap());
      check("the Volunteer role goes with the last of them", u.status === 200 && v.status === 200 && none(l), { u: brief(u), v: brief(v), l });
    }]),
    ...["start_journey", "sign_up_shift", "register_event", "set_stage", "log_hours", "mark_attended"].map(tool => [`§18 ${tool}, a write that belongs to no run`, async check => {
      const { c, before, line } = await start(tool, CASES[tool]), ws = await q("UPDATE agent_writes SET run_id=NULL WHERE run_id=$1 RETURNING id, created_at", [line.run]), said = [];
      for (const w of ws.sort((a, b) => new Date(b.created_at) - new Date(a.created_at))) said.push((await c.api("POST", `/agent/writes/${w.id}/undo`, {})).status);
      await settle(c.id); const l = diff(before, await c.snap());
      check("comes off, all of it", said.every(x => x === 200) && none(l), { said, l });
    }]),
  ]);
};
