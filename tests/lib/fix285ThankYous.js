// tests/lib/fix285ThankYous.js · FIX-285, called by tests/gifts1-money.test.js §6.
//
// A MEETING OR AN EMAIL NEVER MARKS A GIFT'S THANK-YOU DONE, AND EVERY GIFT THAT WAITS FOR THANKS KEEPS AN OPEN ONE.
//
// Each case is a person of their own. `owe` reads, for every gift under "To thank", the open thank-yous that are for it (the
// person's step, or the gift's own task): exactly one, never none, never two. The journey's own step, status, day and
// scheduled automatic email are read beside it and have to be the same as for somebody with no gift and no meeting.
//
// RED ON MAIN (seen, 26 of the 35 lines): the note marks the $20 thank-you done and nothing takes its place; a gift that
// comes in while a journey's step is open gets none; a Done beside "$40" asks about, and thanks for, the $20.
//
// HOW IT GOES RED (planted, seen red, then put back):
//   · server/thanks/contactStep.js: `thanks` always false, so a contact closes the step as an outcome     → P1 to P5
//   · server/boot/helpers-3.js openGiftThread: no `keep` when the step finds no place                          → P6
//   · server/thanks/thankPair.js pairOf: the step's opening gift in place of newestForStep                       → P7
//   · contactStep.js: `declined` answering nobody                                                             → P10
//   · server/outreach/meetingNote.js: no second answerSteps before openTyped                                   → P14 twice
//   · server/thanks/giftCloses.js close: newestForStep in place of newestOwed                                   → P15
//   · contactStep.js holdAll: no gifts held; giftSignals.js thanked: no `thanking` first; core/thankable.js: no NOWAIT → P16
//   · contactStep.js tasksFor: no step owner in `thankable`                                                    → P17
//   · contactStep.js stoodFor: renewals not left out                                                           → P18
//   · contactStep.js declined: `away` not read                                                                 → P19
//   · server/outreach/giftNotThanked.js: no `waitAgain`                                                         → P20 twice
// The two directions of an email are in tests/thread3-human.test.js §1b.
"use strict";
const { dayOffset, testNow } = require("../clock");
const { mailTypesOn } = require("../helpers");
const { AWAITING } = require("../../shared/numbers/thanks");
const { THANK_TYPES } = require("../../server/shared/thankYouOnce");
const day = (n = 0) => dayOffset(n);
// Just now, and never before today began: a meeting ten minutes ago was yesterday's from midnight to 12:10 AM New York, before the
// gift it is the answer to, and its note rightly left that gift's thank-you alone.
const BEGAN = "GREATEST(NOW()-INTERVAL '10 minutes', date_trunc('day', NOW() AT TIME ZONE 'America/New_York') AT TIME ZONE 'America/New_York')";
const ENDED = `LEAST(NOW(), ${BEGAN}+INTERVAL '5 minutes')`;
const wait = ms => new Promise(r => setTimeout(r, ms));

async function run({ ORG, tok, api, q, ok, person }) {
  const all = (rows, f) => rows.map(f).join(", ") || "none";
  // "$20: task, $40: step" for the gifts that wait, and any thank-you left open for a gift that doesn't.
  const owe = async d => {
    const gifts = await q(`SELECT g.id, g.amount::int AS a FROM gifts g WHERE g.org_id=$1 AND g.donor_id=$2 AND ${AWAITING("g")} ORDER BY g.amount`, [ORG, d]);
    const tasks = await q(`SELECT COALESCE(thanks_gift_id, source_gift_id) AS g, title FROM tasks WHERE org_id=$1 AND donor_id=$2 AND done=0 AND voided_at IS NULL AND thread_id IS NULL
                              AND (thanks_gift_id IS NOT NULL OR created_by='system:workflow:instant_gift_thanks')`, [ORG, d]);
    const [s] = await q(`SELECT opening_gift_id AS g FROM threads WHERE org_id=$1 AND donor_id=$2 AND closed_at IS NULL AND next_step_type = ANY($3)`, [ORG, d, THANK_TYPES]);
    const kinds = id => [...tasks.filter(t => t.g === id).map(() => "task"), ...(s && s.g === id ? ["step"] : [])].join("+") || "NONE";
    const loose = tasks.filter(t => !gifts.some(g => g.id === t.g)).length + (s && s.g && !gifts.some(g => g.id === s.g) ? 1 : 0);
    return all(gifts, g => `$${g.a}: ${kinds(g.id)}`) + (loose ? `, and ${loose} for a gift that is not waiting` : "");
  };
  const titles = async d => all(await q(`SELECT title FROM tasks WHERE org_id=$1 AND donor_id=$2 AND done=0 AND voided_at IS NULL AND thanks_gift_id IS NOT NULL ORDER BY title`, [ORG, d]), t => t.title);
  const openStep = async d => all(await q(`SELECT next_step_label l, due_date::text due FROM threads WHERE org_id=$1 AND donor_id=$2 AND closed_at IS NULL`, [ORG, d]), t => `${t.l} ${t.due}`);
  // The journey: each step's status and day, the step's own row on the Thread, and the automatic email that is scheduled.
  const plan = async d => all(await q(
    `SELECT s.label, s.status, s.due_date::text due, t.due_date::text td, t.closed_at IS NULL AS open,
            (SELECT string_agg(j.status || ' ' || j.send_on::text, ',') FROM journey_sends j WHERE j.step_id = s.id) AS mail
       FROM cultivation_plan_steps s JOIN cultivation_plans p ON p.id=s.plan_id LEFT JOIN threads t ON t.id=s.thread_id
      WHERE p.org_id=$1 AND p.donor_id=$2 ORDER BY s.seq`, [ORG, d]), s => `${s.label} ${s.status} ${s.due}${s.td ? ` (${s.open ? "open" : "closed"} ${s.td})` : ""}${s.mail ? ` email ${s.mail}` : ""}`);
  const until = async (read, want) => { let v; for (let i = 0; i < 60; i++) { v = await read(); if (v === want) return v; await wait(250); } return v; };
  // The work a gift, a note or a Done sets off in the background is finished.
  const settle = async () => { for (let i = 0, clear = 0; i < 80 && clear < 2; i++) { const [r] = await q(`SELECT COUNT(*)::int n FROM job_queue WHERE status IN ('queued','running') AND payload::text LIKE $1`, [`%${ORG}%`]); clear = r.n ? 0 : clear + 1; await wait(200); } };
  let n = 0;
  const who = (key, name) => person(`t285${key}`, name);
  const give = async (d, amount, back = 0, more = {}) => { const r = await api("POST", `/donors/${d}/gifts`, tok, { amount, date: day(-back), ...more }); await settle(); return r.body.gift && r.body.gift.id; };
  const meet = async (...ids) => { const ev = `cal_${ORG}_285_${++n}`; await q(`INSERT INTO calendar_events (id,org_id,owner_user_id,provider,provider_event_id,title,starts_at,ends_at,location,person_ids,created_by,created_by_name)
      VALUES ($1,$2,$3,'google',$1,'Coffee',${BEGAN},${ENDED},'Harbor Cafe',$4,'system:test','test')`, [ev, ORG, `u_${ORG}`, ids]); return ev; };
  const note = async (ev, more = {}) => { const r = await api("POST", `/calendar/events/${ev}/log`, tok, { note: "Good talk.", ...more }); await settle(); return r.status; };
  const money = (ev, d) => ({ idempotencyKey: `meeting:${ev}:${d}:gift`, askIfOnFile: true });
  const is = async (what, d, want, more = {}) => {
    const got = await until(() => owe(d), want), rest = {};
    for (const [k, w] of Object.entries(more)) rest[k] = [await until(() => ({ titles, openStep, plan })[k](d), w), w];
    ok(`§6 ${what}`, got === want && Object.values(rest).every(([g, w]) => g === w), { got, want, ...rest });
  };

  // They have used Steward for a year, so every gift here waits (a gift from before the start day is only owed while its draft waits).
  // Two journeys started by hand: one whose first step is two months away, and one whose first step is an email that sends itself.
  await q(`UPDATE orgs SET emails_enabled=true, onboarded_at=COALESCE(onboarded_at,NOW()), receipt_address='12 Quay Street, Saltmarsh, ME 04101' WHERE id=$1`, [ORG]);
  await mailTypesOn(ORG);
  await q(`UPDATE donors SET created_at=NOW()-INTERVAL '400 days' WHERE id=$1`, [await who("first", "Agatha Prynne")]);   // the day they started with Steward
  const words = ((await api("POST", "/email-templates", tok, { starterKey: "first_gift_welcome" })).body.template || {}).id;
  await api("PUT", `/email-templates/${words}`, tok, { subject: "News for {{first_name}}", publish: true });
  const journey = async (name, steps) => { const r = await api("POST", "/journeys", tok, { name, trigger: "by_hand", enabled: true, steps }); return (r.body.journey || r.body).id; };
  const slow = await journey("Spring welcome 285", [{ label: "Say hello", type: "follow_up", offsetDays: 60 }, { label: "Invite them in", type: "follow_up", offsetDays: 90 }]);
  const auto = await journey("News by itself 285", [{ label: "Send the news", type: "send", offsetDays: 3, draft: `template:${words}` }, { label: "Call them", type: "follow_up", offsetDays: 20 }]);
  const on = await api("POST", `/journeys/${auto}/steps/0/auto`, tok, { on: true, confirm: true });
  const start = async (j, d) => { const r = await api("POST", `/journeys/${j}/apply`, tok, { donorIds: [d] }); await settle(); return r.status; };
  // What each journey says for somebody with no gift and no meeting: every case below has to read the same.
  const plain = await who("twin", "Barnaby Quell"), plainAuto = await who("twin2", "Cosima Drake");
  await q(`UPDATE donors SET auto_email=true, email='cosima285@auto1.example' WHERE id=$1`, [plainAuto]);
  await start(slow, plain); await start(auto, plainAuto);
  const SLOW = await plan(plain), AUTO = await plan(plainAuto), HELLO = await openStep(plain);
  ok("§6 P (the two journeys run, and one of them has its email scheduled)", on.status === 200 && /Say hello open/.test(SLOW) && /Send the news open .* email scheduled/.test(AUTO), { on: on.body, SLOW, AUTO });

  const NOTE = a => `Send thank-you note for the $${a} gift`;
  await Promise.all([
    (async () => {
      const d = await who("p1", "Imogen Pairwood"); await give(d, 20, 3); await start(slow, d);
      const ev = await meet(d); await give(d, 40, 0, money(ev, d)); await note(ev);
      await is("P1 $20 waits, a journey waits, $40 comes from a meeting, then its note: each gift has one thank-you and the journey opens its step on its day", d, "$20: task, $40: task",
        { titles: `${NOTE(20)}, ${NOTE(40)}`, openStep: HELLO, plan: SLOW });
      const said = await note(await meet(d));
      await is("P1 …and a second note adds nothing and marks nothing thanked", d, "$20: task, $40: task", {});
      ok("§6 P1 (the second note is in)", said === 200, said);
    })(),
    (async () => {
      const d = await who("p2", "Jessamy Thorne"); await give(d, 20, 3);
      const ev = await meet(d); await give(d, 40, 0, money(ev, d)); await note(ev);
      await is("P2 the same with no journey", d, "$20: task, $40: step", { titles: NOTE(20) });
    })(),
    (async () => {
      const d = await who("p3", "Leopold Finch"); await give(d, 20, 3); const ev = await meet(d);
      const twice = await Promise.all([note(ev), note(ev)]);
      await is("P3 a note with no money, pressed twice at once: the $20 keeps one thank-you", d, "$20: task", { titles: NOTE(20), openStep: "none" });
      ok("§6 P3 (both presses are told it is saved)", twice.join() === "200,200", twice);
    })(),
    (async () => {
      const d = await who("p4", "Mirabel Stroud"); await give(d, 20, 3); await note(await meet(d), { nextStep: "Send photos", nextStepDate: day(9) });
      await is("P4 a note with a next step typed: it is the open one, and the thank-you is the gift's task", d, "$20: task", { titles: NOTE(20), openStep: `Send photos ${day(9)}` });
    })(),
    (async () => {
      const d = await who("p5", "Nerissa Vaughn"); await q(`UPDATE donors SET auto_email=true, email='nerissa285@auto1.example' WHERE id=$1`, [d]);
      await give(d, 20, 5); await start(auto, d); await note(await meet(d));
      await q(`UPDATE cultivation_plans SET created_at=NOW()-INTERVAL '10 minutes' WHERE org_id=$1 AND donor_id=$2`, [ORG, d]); await api("POST", "/journeys/run-sweep", tok, {}); await settle();   // the hourly check
      await is("P5 a journey whose email sends itself was waiting: same step, same day, same scheduled email, and the $20 keeps its thank-you", d, "$20: task", { plan: AUTO });
    })(),
    (async () => {
      const d = await who("p6", "Orlando Peake"); await start(slow, d); await give(d, 40, 0);
      await is("P6 a journey's step holds the place, then a gift comes in: the gift has its thank-you and the journey keeps its step", d, "$40: task", { titles: NOTE(40), openStep: HELLO, plan: SLOW });
    })(),
    (async () => {
      const d = await who("p7", "Philippa Rowe"); await give(d, 20, 3); await give(d, 40, 0);
      const [t] = await q(`SELECT id FROM threads WHERE org_id=$1 AND donor_id=$2 AND closed_at IS NULL`, [ORG, d]);
      const ask = (await api("GET", `/threads/${t.id}/thanks-pair`, tok)).body || {};
      await api("POST", `/threads/${t.id}/done`, tok, { thanks: "elsewhere" }); await settle();
      const now = await q(`SELECT g.amount::int a FROM gifts g WHERE g.org_id=$1 AND g.donor_id=$2 AND ${AWAITING("g")}`, [ORG, d]);
      ok("§6 P7 two gifts wait and one step is done: it asks about the $40 it names, and thanks for that one", /\$40 gift/.test(ask.sentence || "") && !/\$20/.test(ask.sentence || "") && now.map(r => r.a).join() === "20", { ask: ask.sentence, waiting: now });
      await is("P7 …and the $20 then has a thank-you of its own", d, "$20: task", { titles: NOTE(20) });
      await api("POST", `/threads/${t.id}/done`, tok, { done: false }); await settle();
      const [left] = await q(`SELECT COUNT(*)::int n FROM tasks WHERE org_id=$1 AND donor_id=$2 AND thanks_gift_id IS NOT NULL AND done=0 AND voided_at IS NULL`, [ORG, d]);
      const back = await q(`SELECT g.amount::int a FROM gifts g WHERE g.org_id=$1 AND g.donor_id=$2 AND ${AWAITING("g")} ORDER BY 1`, [ORG, d]);
      ok("§6 P7 …Undo of that Done: both gifts wait, the step is open, and the task it left is gone", left.n === 0 && back.map(r => r.a).join() === "20,40" && /Send thank-you note/.test(await openStep(d)), { left: left.n, back, step: await openStep(d) });
    })(),
    (async () => {
      const d = await who("p8", "Quentin Marlowe"), g = await give(d, 20, 3); await note(await meet(d)); await until(() => owe(d), "$20: task");
      await api("POST", "/acknowledgments/mark", tok, { giftIds: [g], via: "email" }); await settle();
      await is("P8 thanked from the queue: its task is finished with it", d, "none");
      await api("POST", `/gifts/${g}/not-thanked`, tok); await settle();
      await is("P8 …and taking that back opens it again", d, "$20: task");
      await api("DELETE", `/gifts/${g}`, tok); await settle();
      await is("P8 …and the gift deleted takes its task with it", d, "none");
    })(),
    (async () => {
      const d = await who("p9", "Rosalind Birch"); await start(slow, d); const g = await give(d, 20, 3, { thanked: true });
      const [r] = await q(`SELECT ${AWAITING("g")} AS w FROM gifts g WHERE id=$1`, [g]); await note(await meet(d));
      ok("§6 P9 a gift ticked Thanked as it was typed gets no thank-you", r.w === false && await owe(d) === "none", { waiting: r.w, owe: await owe(d) });
    })(),
    (async () => {
      const d = await who("p10", "Sylvester Crane"); await give(d, 20, 3);
      const [t] = await q(`SELECT id FROM threads WHERE org_id=$1 AND donor_id=$2 AND closed_at IS NULL`, [ORG, d]);
      await api("POST", `/threads/${t.id}/done`, tok, { thanks: "not_needed" }); await settle();
      await note(await meet(d)); await give(d, 40, 0); await note(await meet(d), { nextStep: "Send photos", nextStepDate: day(9) });
      const back = await until(() => titles(d), NOTE(40));
      ok("§6 P10 \"No thank-you needed\" never comes back as a task, whatever happens next", back === NOTE(40), back);
    })(),
    (async () => {
      const a = await who("p11", "Theodora Lisle"), b = await who("p12", "Ulysses Lisle"); await give(a, 20, 3); await give(b, 30, 3);
      const ev = await meet(a, b); await Promise.all([note(ev), note(ev)]);
      await is("P11 a couple at one meeting: hers", a, "$20: task", { titles: NOTE(20) });
      await is("P11 …and theirs", b, "$30: task", { titles: NOTE(30) });
    })(),
    (async () => {
      const d = await who("p13", "Winifred Astley"); await start(slow, d); const ev = await meet(d);
      await Promise.all([20, 30, 40].map(a => api("POST", `/donors/${d}/gifts`, tok, { amount: a, date: day(-a / 10) })).concat(note(ev))); await settle();
      // One step stands for the gifts typed while it is open, until it is done; then each of the others has its own.
      const [t] = await q(`SELECT id FROM threads WHERE org_id=$1 AND donor_id=$2 AND closed_at IS NULL AND next_step_type = ANY($3)`, [ORG, d, THANK_TYPES]);
      if (t) { await api("POST", `/threads/${t.id}/done`, tok, { thanks: "elsewhere" }); await settle(); }
      const now = await owe(d);
      ok("§6 P12 three gifts and a note at the same moment, the step done if there is one: one thank-you for each that still waits", now.split(", ").length === (t ? 2 : 3) && now.split(", ").every(x => /^\$\d+: task$/.test(x)), now);
    })(),
    (async () => {
      // The $20 has its own task, the $40 opened the step, a journey whose email sends itself waits behind it, and the $40 is
      // thanked from the queue. The step stays, as before FIX-285, and names the $20: nothing opens, and no email is scheduled.
      const d = await who("p18", "Clemency Hart"); await q(`UPDATE donors SET auto_email=true, email='clemency285@auto1.example' WHERE id=$1`, [d]);
      await give(d, 20, 3); await note(await meet(d)); const g = await give(d, 40, 0); await start(auto, d);
      const held = await plan(d); await is("P15 the $20 has its task and the $40 the step, with a journey waiting", d, "$20: task, $40: step");
      await api("POST", "/acknowledgments/mark", tok, { giftIds: [g], via: "email" }); await settle();
      const [t] = await q(`SELECT id FROM threads WHERE org_id=$1 AND donor_id=$2 AND closed_at IS NULL`, [ORG, d]);
      const ask = t ? ((await api("GET", `/threads/${t.id}/thanks-pair`, tok)).body || {}).sentence || "" : "", now = await plan(d), left = await titles(d);
      ok("§6 P15 …the $40 is thanked: the journey still waits with no email scheduled, and the step is the $20's one thank-you", now === held && !/email|open/.test(now) && /\$20 gift/.test(ask) && left === "none", { held, now, ask, left });
      await api("POST", `/gifts/${g}/not-thanked`, tok); await settle();
      await is("P15 …and taking that back: each has its own again", d, "$20: task, $40: step", { plan: held });
    })(),
    (async () => {
      // Somebody else holds one of a couple's two gifts and then asks for the other, as deleting a gift does. The note and
      // "Mark as thanked" wait meanwhile, and may not have kept the other one, or the two stop each other ("deadlock detected").
      const a = await who("p19", "Dorothea Wren"), b = await who("p20", "Edmund Wren"), ga = await give(a, 20, 3), gb = await give(b, 30, 3), two = [ga, gb].sort();
      const against = async (first, then, act) => {
        const c = new (require("pg").Client)({ connectionString: process.env.DATABASE_URL || "postgresql://steward@localhost:5544/steward_loadtest", ssl: false }); await c.connect(); let done = false, other = "taken", early;
        try {
          await c.query("BEGIN"); await c.query("SELECT id FROM gifts WHERE id=$1 FOR UPDATE", [first]); const going = act().then(r => { done = true; return r; });
          await wait(700); early = done; await c.query("SELECT id FROM gifts WHERE id=$1 FOR UPDATE", [then]).catch(e => { other = e.message; });
          await c.query("ROLLBACK"); return `${early ? "did not wait" : "waited"}, ${other}, ${await going}`;
        } finally { await c.end(); }
      };
      const said = [], mark = async () => (await api("POST", "/acknowledgments/mark", tok, { giftIds: [two[1], two[0]], via: "email" })).status;
      for (const [x, y] of [two, [...two].reverse()]) { const ev = await meet(a, b); said.push(await against(x, y, () => note(ev))); }
      for (const [x, y] of [two, [...two].reverse()]) {
        await q("UPDATE gifts SET id=id WHERE id=$1", [x]);   // stored last now, so an UPDATE in no set order meets the other one first
        said.push(await against(x, y, mark)); for (const g of two) await api("POST", `/gifts/${g}/not-thanked`, tok); await settle();
      }
      ok("§6 P16 a couple: their meeting's note, and \"Mark as thanked\", wait for one gift without holding the other", said.every(s => s === "waited, taken, 200"), said);
    })(),
    (async () => {
      const d = await who("p21", "Florian Teague"); await give(d, 20, 3);
      await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,'x','Ben Harrow','staff') ON CONFLICT DO NOTHING`, [`u285_${ORG}`, ORG, `ben285@${ORG}.local`]);
      await q(`UPDATE threads SET owner_id=$3, owner_name='Ben Harrow', next_step_label='Send a thank-you card with the choir photo' WHERE org_id=$1 AND donor_id=$2 AND closed_at IS NULL`, [ORG, d, `u285_${ORG}`]);
      await note(await meet(d)); await is("P17 a step given to a colleague, in words she wrote", d, "$20: task", { titles: "Send a thank-you card with the choir photo" });
      const [t] = await q(`SELECT assigned_to_name AS n FROM tasks WHERE org_id=$1 AND donor_id=$2 AND thanks_gift_id IS NOT NULL`, [ORG, d]);
      ok("§6 P17 …the task is still that colleague's", t && t.n === "Ben Harrow", t);
    })(),
    (async () => {
      const d = await who("p22", "Harriet Moss"); await give(d, 20, 3);
      for (const a of [11, 12]) await q(`UPDATE gifts SET recurring_subscription_id=$2 WHERE id=$1`, [await give(d, a, 0), `sub285_${ORG}`]);
      await note(await meet(d)); await settle();
      ok("§6 P18 two monthly charges came in while the $20's step was open: a note gives the $20 its task and the charges none", await titles(d) === NOTE(20), await titles(d));
    })(),
    (async () => {
      const d = await who("p23", "Isidore Vane"), e = await who("p24", "Juniper Ashe"); await give(d, 20, 3); await give(e, 20, 3);
      const [t] = await q(`SELECT id FROM threads WHERE org_id=$1 AND donor_id=$2 AND closed_at IS NULL`, [ORG, d]);
      const put = await api("POST", `/threads/${t.id}/dismiss`, tok, { reason: "handled_outside" });
      await note(await meet(e)); const [k] = await q(`SELECT id FROM tasks WHERE org_id=$1 AND donor_id=$2 AND thanks_gift_id IS NOT NULL AND voided_at IS NULL`, [ORG, e]);
      const gone = k ? await api("DELETE", `/tasks/${k.id}`, tok) : {};
      for (const x of [d, e]) { await note(await meet(x)); await give(x, 40, 0); await note(await meet(x)); }
      const now = [await titles(d), await titles(e)];
      ok("§6 P19 a step dismissed as handled outside Steward, and a task she deleted, never come back", put.status === 200 && gone.status === 200 && now.every(x => x === NOTE(40)), { put: put.status, gone: gone.status, now });
    })(),
    (async () => {
      const d = await who("p25", "Kester Lowe"), g = await give(d, 40, 1), [t] = await q(`SELECT id FROM threads WHERE org_id=$1 AND donor_id=$2 AND closed_at IS NULL`, [ORG, d]);
      await api("POST", `/threads/${t.id}/done`, tok, { thanks: "elsewhere" }); await settle(); await q(`UPDATE gifts SET created_at=created_at-INTERVAL '1 day' WHERE id=$1`, [g]);
      await give(d, 60, 0); await api("POST", `/gifts/${g}/not-thanked`, tok); await settle();
      await is("P20 \"Mark not thanked\" once a later gift has the place: each has its own", d, "$40: task, $60: step", { titles: NOTE(40) });
      await api("POST", `/gifts/${g}/not-thanked`, tok); await settle(); await is("P20 …and pressed again adds nothing", d, "$40: task, $60: step");
    })(),
    (async () => {
      // Booked in Steward: the meeting takes over the person's open step, and its note puts the thank-you back.
      const booked = async (key, name, typed, amount) => {
        const d = await who(key, name); await give(d, 20, 3); await start(slow, d);
        const at = testNow() + 6e5, b = await api("POST", `/donors/${d}/book-visit`, tok, { title: "Coffee", startsAt: new Date(at).toISOString(), endsAt: new Date(at + 36e5).toISOString() });
        await q(`UPDATE calendar_events SET starts_at=${BEGAN}, ends_at=${ENDED} WHERE id=$1`, [b.body.id]);
        if (amount) await give(d, amount, 0, money(b.body.id, d));
        await note(b.body.id, typed ? { nextStep: "Send photos", nextStepDate: day(9) } : {}); return d;
      };
      const [plain, typed, both] = await Promise.all([booked("p15", "Yolanda Finch"), booked("p16", "Zachary Oakes", true), booked("p17", "Beatrix Holm", true, 40)]);
      const hers = `Send photos ${day(9)}`;
      await is("P14 a meeting booked in Steward: its note puts the thank-you step back", plain, "$20: step");
      await is("P14 …with a next step typed: hers is the open step, and the $20 has its task", typed, "$20: task", { openStep: hers, titles: NOTE(20) });
      await is("P14 …with a $40 gift from it too: one task each", both, "$20: task, $40: task", { openStep: hers });
    })(),
  ]);
  // "Gift received → notify the team" writes the same gift's task: still one.
  await api("GET", "/workflows", tok);
  await q(`UPDATE workflows SET enabled=true, config='{"notify":"both","threshold":0}' WHERE org_id=$1 AND recipe_key='instant_gift_thanks'`, [ORG]);
  const d = await who("p14", "Xanthe Moore"); await give(d, 20, 1); await start(slow, d); await note(await meet(d));
  await is("P13 with \"Gift received, notify the team\" on, a gift still has one", d, "$20: task");
  await q(`UPDATE workflows SET enabled=false WHERE org_id=$1 AND recipe_key='instant_gift_thanks'`, [ORG]);
  for (const j of [slow, auto]) await api("PATCH", `/journeys/${j}`, tok, { enabled: false });
}
module.exports = { run };
