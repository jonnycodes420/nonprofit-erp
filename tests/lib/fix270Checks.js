// tests/lib/fix270Checks.js · FIX-270. UNDOING A BANK DEPOSIT TAKES WHAT ITS GIFTS STARTED WITH IT, AND PUTS A PLEDGE AND A
// MEMBERSHIP BACK. Run by tests/fix86-deposit-on-file.test.js, after fix255Checks.js.
//
// The emails are read at a stand-in mail service, after the next three mornings have run on a server of this file's own.
//
// Seen red: see docs/history/FIX-270.md (main, and one part of the fix taken out at a time).
"use strict";
const http = require("http"), { Client } = require("pg");
const H = require("../helpers"), { api, q, ok } = H;
const { freshOrg, person, give, PASSWORD } = require("../fleet/lib/org");
const { dayOffset } = require("../clock");
const { assertSurfacesAgree } = require("./surfacesAgree");
const { breakable, sleep } = require("./fix255Checks");

const DB = process.env.DATABASE_URL || "postgresql://steward@localhost:5544/steward_loadtest";
const said = r => (r.body && (r.body.sentence || r.body.message || r.body.error)) || null;
const same = (what, got, want) => ok(what, JSON.stringify(got) === JSON.stringify(want), { got, want });
const settle = o => H.drainQueue({ orgId: o.id });
const undo = (o, id) => api("POST", `/imports/${id}/reverse`, o.tok, {});
const box = async (o, id) => said(await api("GET", `/imports/${id}/undo-preview`, o.tok));
const slip = (o, lines, x = {}) => ({ paste: lines.map(([name, amount], i) => `${name}\t${amount}.00\tGeneral\t${100 + i}`).join("\n"), depositDate: dayOffset(0), slipTotal: `${lines.reduce((s, l) => s + l[1], 0)}.00`,
  lines: [], confirmFarOutsideLines: lines.map((_, i) => i + 1), ...x, resolutions: Object.fromEntries(lines.map((l, i) => [i + 1, { fundId: o.fund, ...(l[2] || {}) }])) });
const press = async (o, body) => { const r = await api("POST", "/deposits/commit", o.tok, body); await settle(o); return r; };

async function org(tag) {
  const id = `org_fleet_f270${tag}`, tok = await freshOrg(id, "Alder House (test)", { sql: "UPDATE orgs SET onboarded_at=NOW()-INTERVAL '400 days', created_at=NOW()-INTERVAL '400 days', receipt_address='1 Way', timezone_confirmed_at=NOW(), emails_enabled=true WHERE id=$1" });
  await q("INSERT INTO fin_funds (id,org_id,name,restricted) VALUES ($1,$2,'General',false)", [`ff_${id}`, id]);
  return { id, tok, tag, fund: `ff_${id}` };
}

// ── What a gift starts ──────────────────────────────────────────────────────
// FIX-272 starts from the same organizations (fix272Checks.js). `w`: the server whose mornings run; `mail`: what its stand-in mail service was given.
function emailKit(w, mail) {
  const journey = (o, key, name, trigger, steps, x = {}) => q(`INSERT INTO cultivation_templates (id,org_id,name,trigger_key,trigger_filters,trigger_amount_cents,steps,journey_enabled,ever_enabled,exclusive,priority,created_by,created_by_name)
    VALUES ($1,$2,$3,$4,'{}',$5,$6,true,true,$7,$8,'system:test','t')`, [`${key}_${o.id}`, o.id, name, trigger, x.cents || null, JSON.stringify(steps), !!x.exclusive, x.priority || 20]);
  // An organization whose journey and (for a first gift) sequence each send one email of their own, the next morning.
  const world = async (tag, { trigger = "first_gift", before = null, older = false, call = false, known = true } = {}) => {
    const o = await org(tag); o.ada = `ada${tag}@camp.test`; o.trigger = trigger;
    await q("INSERT INTO org_mail_types (org_id,type_key,is_on,audience,set_at,created_by) SELECT $1,k,true,'everyone',NOW(),'system:test' FROM unnest($2::text[]) k ON CONFLICT (org_id,type_key) DO UPDATE SET is_on=true", [o.id, require("../../server/mail/mailTypes").TYPES.map(t => t.key)]);
    if (known) o.person = await person(o.tok, "Ada Lane", { email: o.ada });
    if (before) { await give(o.tok, o.person, { amount: before, date: dayOffset(-300), paymentMethod: "Check", fundId: o.fund }); await settle(o); }
    const t = (await api("POST", "/email-templates", o.tok, { starterKey: "first_gift_welcome" })).body.template;
    await api("PUT", `/email-templates/${t.id}`, o.tok, { subject: "From the journey", publish: true });
    if (older) { await journey(o, "jo", "Older journey", "by_hand", [{ type: "follow_up", label: "Old call", offsetDays: 2 }], { exclusive: true, priority: 5 }); await api("POST", `/journeys/jo_${o.id}/apply`, o.tok, { donorIds: [o.person] }); await settle(o); }
    await journey(o, "jn", "New donor welcome", trigger, [...(call ? [{ type: "thank", label: "Call to say thank you", offsetDays: 0 }] : []), { type: "send", label: "Welcome note", offsetDays: 1, draft: "template:" + t.id }, { type: "follow_up", label: "Ask how it went", offsetDays: 20 }],
      { cents: trigger === "gift_over" ? 1000 : null, exclusive: older });
    const on = await api("POST", `/journeys/jn_${o.id}/steps/${call ? 1 : 0}/auto`, o.tok, { on: true, confirm: true });
    const s = await api("POST", "/sequences/tracked", o.tok, { name: "First gift emails", trigger: "first_gift", tracks: [{ key: "everyone", label: "Everyone else", rule: "everyone_else", value: "" }], steps: [{ trackKey: "everyone", dayOffset: 0, subject: "From the sequence", body: "Hi", sendEvenAfterGift: true }] });
    const live = await api("POST", `/sequences/tracked/${s.body.id}/turn-on`, o.tok, {});
    if (on.status > 299 || live.status > 299) throw new Error(`the emails of ${tag} could not be turned on: ${on.text} ${live.text}`);
    o.token = (await w.post("/auth/login", { email: `${o.id}@fleet.test`, password: PASSWORD })).body.token;
    return o;
  };
  const has = async o => (await q(`SELECT (SELECT COUNT(*) FROM gifts WHERE org_id=$1)::int AS gifts, (SELECT COALESCE(string_agg(template_name || ' ' || status, ', ' ORDER BY template_name, status), '') FROM cultivation_plans WHERE org_id=$1 AND status <> 'abandoned') AS journeys,
      (SELECT COUNT(*) FROM sequence_enrollments WHERE org_id=$1 AND status='active')::int AS sequences, (SELECT COUNT(*) FROM cultivation_plan_steps WHERE org_id=$1 AND status IN ('open','pending'))::int AS steps,
      (SELECT COUNT(*) FROM threads t JOIN cultivation_plan_steps s ON s.thread_id=t.id WHERE t.org_id=$1 AND t.closed_at IS NULL)::int AS open`, [o.id]))[0];
  const emails = o => mail.filter(m => String(m.to).includes(`${o.tag}@camp.test`)).map(m => m.subject).sort().join(", ");
  // The next three mornings. The gift is made nine days old first: somebody who gave this week is let be, and that must not be why.
  const mornings = async o => {
    const moved = await q("UPDATE gifts g SET date=$2 FROM gifts was WHERE was.id=g.id AND g.org_id=$1 AND g.date > $2 RETURNING g.id, was.date", [o.id, dayOffset(-9)]);
    const [s] = await q("SELECT send_on::text AS d FROM journey_sends WHERE org_id=$1 ORDER BY send_on", [o.id]), first = +new Date(`${(s && s.d) || dayOffset(1)}T14:30:00Z`);
    for (const n of [0, 1, 2]) {
      const now = new Date(first + n * 864e5).toISOString();
      await w.post("/journey-sends/run", { now }, o.token);
      await q("UPDATE sequence_enrollments SET next_send_at=NOW()-INTERVAL '1 hour' WHERE org_id=$1 AND status='active'", [o.id]);
      await w.post("/sequences/tracked/run", { now }, o.token);
    }
    for (const g of moved) await q("UPDATE gifts SET date=$2 WHERE id=$1", [g.id, g.date]);
    await sleep(150);
    return emails(o);
  };
  return { journey, world, has, emails, mornings };
}
const NONE = { gifts: 0, journeys: "", sequences: 0, steps: 0, open: 0 }, BOTH = "From the journey, From the sequence";
const STARTED = { gifts: 1, journeys: "New donor welcome active", sequences: 1, steps: 2, open: 1 };
async function emailChecks(w, mail) {
  const { journey, world, has, mornings } = emailKit(w, mail);
  const UNDONE = "Undone. 1 gift removed, 1 journey and 1 email sequence it started stopped. Nothing was sent. Nothing else was touched.";
  const BOX = "Undo removes 1 gift, 1 timeline line, and stops 1 journey and 1 email sequence its gift started. It sends nothing and starts nothing.";

  const one = async (tag, what, opts, { lines = [["Ada Lane", 50]], asks = BOX, says = UNDONE, leaves = NONE, begins = STARTED, called = false } = {}) => {
    const o = await world(tag, opts), r = await press(o, slip(o, lines, opts.known === false ? { lines: [{ line: 1, email: o.ada }, ...(lines[1] ? [{ line: 2, email: `bea${tag}@camp.test` }] : [])] } : {}));
    same(`${what}: its gifts start what they start`, { status: r.status, ...await has(o) }, { status: 201, ...begins });
    if (called) {
      const [s] = await q("SELECT thread_id FROM cultivation_plan_steps WHERE org_id=$1 AND status='open'", [o.id]);
      await api("POST", `/threads/${s.thread_id}/done`, o.tok, { note: "Called", thanks: "elsewhere" }); await settle(o);
    }
    same(`${what}: the box says what stops`, await box(o, r.body.id), asks);
    const u = await undo(o, r.body.id); await settle(o);
    same(`${what}: so does the answer`, [u.status, said(u)], [200, says]);
    same(`${what}: nothing its gifts started is left`, await has(o), leaves);
    same(`${what}: nobody is emailed on the next three mornings`, await mornings(o), "");
    return o;
  };
  const second = { gifts: 2, journeys: "New donor welcome active", sequences: 0, steps: 2, open: 0 }, stoppedOne = "Undone. 1 gift removed, 1 journey it started stopped. Nothing was sent. Nothing else was touched.", asksOne = BOX.replace(" and 1 email sequence", "");
  const onFile = async () => {
    const o = await one("on", "somebody on file", {});
    const again = await press(o, slip(o, [["Ada Lane", 50]]));
    same("recorded again: the journey and the sequence start once", { status: again.status, ...await has(o) }, { status: 201, ...STARTED });
    same("…and their emails go, once each", await mornings(o), BOTH);
    const u = [await box(o, again.body.id), said(await undo(o, again.body.id))]; await settle(o);
    same("undone after both emails went: both sentences say so", u, ["Undo removes 1 gift, 1 timeline line, and stops 1 journey its gift started. 2 emails its gift started already went, to Ada Lane, and can't be taken back. It sends nothing and starts nothing.",
      "Undone. 1 gift removed, 1 journey it started stopped. 2 emails its gift started already went, to Ada Lane, and can't be taken back. Undo sent nothing. Nothing else was touched."]);
    const third = await press(o, slip(o, [["Ada Lane", 50]]));
    same("recorded a third time: nobody is welcomed twice", [third.status, await has(o), await mornings(o)], [201, { ...NONE, gifts: 1 }, BOTH]);
  };
  const atOnce = async () => {
    const o = await world("now"), r = await w.post("/deposits/commit", slip(o, [["Ada Lane", 50]]), o.token), u = await w.post(`/imports/${r.body.id}/reverse`, {}, o.token); await settle(o);
    same("undone before anything started: nothing starts afterwards", { status: u.status, ...await has(o) }, { status: 200, ...NONE });
    same("undone before anything started: nobody is emailed", await mornings(o), "");
  };
  // Theirs to keep: a journey somebody put them on, one another gift started, and another organization's.
  const leftAlone = async () => {
    const o = await world("keep", { trigger: "gift_over", before: 20 }), other = await world("oth");
    await journey(o, "jh", "By hand", "by_hand", [{ type: "follow_up", label: "Lunch", offsetDays: 3 }]);
    await api("POST", `/journeys/jh_${o.id}/apply`, o.tok, { donorIds: [o.person] });
    const bea = await person(o.tok, "Bea Moss", { email: `bea${o.tag}@camp.test` }); await give(o.tok, bea, { amount: 40, date: dayOffset(0), paymentMethod: "Check", fundId: o.fund }); await settle(o);
    await press(other, slip(other, [["Ada Lane", 50]]));
    const before = [await has(o), await has(other)], r = await press(o, slip(o, [["Ada Lane", 50]])), started = (await has(o)).journeys;
    await undo(o, r.body.id); await settle(o);
    same("a journey put on by hand, one another gift started and another organization's all go on", { started, now: [await has(o), await has(other)] }, { started: "By hand active, New donor welcome active, New donor welcome active", now: before });
  };
  // The server stops with the journeys out and the gifts still in. The emails run, and only then is Undo pressed again.
  const cutOff = async () => {
    const o = await world("cut"), r = await press(o, slip(o, [["Ada Lane", 50]])), d = await breakable("cut270");
    try {
      const { token } = (await d.post("/auth/login", { email: `${o.id}@fleet.test`, password: PASSWORD })).body;
      d.arm({ only: o.id, at: "UPDATE sequence_enrollments e SET status = 'stopped'" });
      const u = await d.post(`/imports/${r.body.id}/reverse`, {}, token);
      ok("an Undo cut off as it stops the sequences: the server was stopped there", u.status === "no answer" && await d.died(), [u, d.log().slice(-300)]);
    } finally { await d.end(); }
    same("cut off: the journey is out and the gift still in", (({ gifts, journeys }) => ({ gifts, journeys }))(await has(o)), { gifts: 1, journeys: "" });
    const u = await undo(o, r.body.id); await settle(o);
    same("picked up again: the same answer and the same end", [u.status, said(u), await has(o), await mornings(o)], [200, UNDONE, NONE, ""]);
  };
  // Both at the same moment: the journey and the sequence are being written as the gift goes. This connection holds the place each
  // would take, so both stand still with the gift read and not yet started, and Undo is pressed. Then it lets go.
  const race = async () => {
    const o = await world("race"), hold = new Client({ connectionString: DB, ssl: false }); await hold.connect();
    try {
      const [s] = await q("SELECT id FROM sequences WHERE org_id=$1 AND name='First gift emails'", [o.id]);
      await hold.query("BEGIN");
      await hold.query("INSERT INTO cultivation_plans (id,org_id,donor_id,template_id,template_name,applied_on,status) VALUES ('cp_f270hold',$1,$2,$3,'x','2026-01-01','active')", [o.id, o.person, `jn_${o.id}`]);
      await hold.query("INSERT INTO sequence_enrollments (id,org_id,donor_id,sequence_id) VALUES ('se_f270hold',$1,$2,$3)", [o.id, o.person, s.id]);
      const r = await w.post("/deposits/commit", slip(o, [["Ada Lane", 50]]), o.token);
      const waiting = async () => (await q("SELECT COUNT(*)::int AS n FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query ~ '^\\s*(WITH gone AS .DELETE FROM|INSERT INTO) (cultivation_plans|sequence_enrollments)'"))[0].n;
      let stood = 0; for (let n = 0; stood < 2 && n < 200; n++) { await sleep(25); stood = Math.max(stood, await waiting()); }
      const pressed = w.post(`/imports/${r.body.id}/reverse`, {}, o.token); await sleep(700);
      await hold.query("ROLLBACK");
      const u = await pressed; await settle(o);
      same("a journey and a sequence starting as the gift goes: neither is left running", { stood, status: u.status, ...await has(o) }, { stood: 2, status: 200, ...NONE });
    } finally { await hold.end(); }
    same("a journey and a sequence starting as the gift goes: nobody is emailed", await mornings(o), "");
  };
  await Promise.all([onFile(), atOnce(), leftAlone(), cutOff(), race(),
    one("new", "somebody new", { known: false }, { asks: BOX.replace("1 gift,", "1 gift, 1 person,"), says: "Undone. 1 gift removed; 1 person this deposit added is in the trash, restorable for 30 days, 1 journey and 1 email sequence it started stopped. Nothing was sent. Nothing else was touched." }),
    one("two", "two people", { known: false }, { lines: [["Ada Lane", 50], ["Bea Moss", 25]], begins: { gifts: 2, journeys: "New donor welcome active, New donor welcome active", sequences: 2, steps: 4, open: 2 },
      asks: "Undo removes 2 gifts, 2 people, 2 timeline lines, and stops 2 journeys and 2 email sequences their gifts started. It sends nothing and starts nothing.",
      says: "Undone. 2 gifts removed; 2 people this deposit added are in the trash, restorable for 30 days, 2 journeys and 2 email sequences it started stopped. Nothing was sent. Nothing else was touched." }),
    one("call", "a step already done", { call: true }, { called: true, begins: { ...STARTED, steps: 3 } }),
    one("old", "an older journey it replaced", { older: true }, { leaves: { ...NONE, journeys: "Older journey active", steps: 1, open: 1 }, asks: BOX.replace(" and starts nothing.", ". An older journey goes on for 1 person."), says: UNDONE.replace("Nothing else was touched.", "An older journey goes on for 1 person.") }),
    one("over", "a gift over an amount", { trigger: "gift_over", before: 5 }, { begins: second, leaves: { ...NONE, gifts: 1 }, asks: asksOne, says: stoppedOne }),
    one("next", "the next gift", { trigger: "next_gift", before: 5 }, { begins: second, leaves: { ...NONE, gifts: 1 }, asks: asksOne, says: stoppedOne }),
  ]);
}

// ── A pledge paid on a slip ─────────────────────────────────────────────────
async function pledgeChecks() {
  const pledged = async (tag, paid = 0, of = 2) => {
    const o = await org("p" + tag); o.person = await person(o.tok, "Ada Lane", { email: `ada${tag}@camp.test` });
    await api("POST", `/donors/${o.person}/pledges`, o.tok, { amount: 100 * of, dueDate: dayOffset(-3), frequency: "monthly", installmentCount: of });
    [{ id: o.pledge }] = await q("SELECT id FROM pledges WHERE org_id=$1", [o.id]);
    for (let i = 0; i < paid; i++) await give(o.tok, o.person, { amount: 100, date: dayOffset(-60), paymentMethod: "Check", fundId: o.fund, pledgeId: o.pledge });
    await settle(o); await q("DELETE FROM thank_you_drafts WHERE org_id=$1", [o.id]);
    o.inst = (await q("SELECT id FROM pledge_installments WHERE org_id=$1 ORDER BY due_date, seq", [o.id])).map(i => i.id);
    return o;
  };
  const stand = async o => {
    const [p] = await q("SELECT status FROM pledges WHERE id=$1", [o.pledge]), on = (await api("GET", `/donors/${o.person}/pledges`, o.tok)).body, l = (on.pledges || on || [])[0] || {};
    const f = (await api("GET", "/fundraising/pledges", o.tok)).body.pledges.find(x => x.id === o.pledge);   // it lists the open ones
    return { pledge: p.status, profile: [Number(l.paid), Number(l.balance)].join(), list: f ? [f.paid, f.balance].join() : "",
      installments: (await q("SELECT paid_gift_id IS NOT NULL AS gift, paid_at IS NOT NULL AS closed FROM pledge_installments WHERE org_id=$1 ORDER BY due_date, seq", [o.id])).map(i => (i.gift ? "paid" : i.closed ? "closed" : "open")).join(),
      gifts: (await q("SELECT amount::float AS a, pledge_id IS NOT NULL AS p FROM gifts WHERE org_id=$1 ORDER BY created_at, id", [o.id])).map(g => `${g.a}${g.p ? "" : " off the pledge"}`).join(),
      thanks: (await q("SELECT body, also_gift_ids FROM thank_you_drafts WHERE org_id=$1 ORDER BY created_at", [o.id])).map(t => `${(t.body.match(/Thank you for[^.]*?\$[\d,]+/) || [""])[0]} for ${1 + (t.also_gift_ids || []).length}`).join("; ") };
  };
  const FINISHED = n => `Thank you for finishing your pledge of $200 for ${n}`;
  const paid = async (tag, what, { before = 0, lines, answers = [], want, typed }) => {
    const o = await pledged(tag, before), start = await stand(o);
    const r = await press(o, slip(o, lines.map((a, i) => ["Ada Lane", a, { donorId: o.person, ...(answers[i] != null ? { installmentId: o.inst[answers[i]] } : {}) }])));
    const got = await stand(o);
    same(`${what}: the pledge, the profile, the list and the thank-you`, { status: r.status, ...got }, { status: 201, ...want });
    if (typed) {   // the same payment typed on the pledge
      const t = await pledged(tag + "t", before); await api("POST", `/donors/${t.person}/gifts`, t.tok, { amount: lines[0], date: dayOffset(0), paymentMethod: "Check", fundId: t.fund, pledgeId: t.pledge }); await settle(t);
      const { pledge, profile, list, thanks } = await stand(t); same(`${what}: the same payment typed ends the same`, { pledge, profile, list, thanks }, { pledge: got.pledge, profile: got.profile, list: got.list, thanks: got.thanks });
    }
    const a = await assertSurfacesAgree(o.id, { token: o.tok, q, soft: true, label: what }); ok(`${what}: every screen agrees on the money`, a.ok, a.diffs.slice(0, 4));
    const u = await undo(o, r.body.id); await settle(o);
    same(`${what}: Undo puts it all back`, [u.status, await stand(o)], [200, start]);
    const b = await assertSurfacesAgree(o.id, { token: o.tok, q, soft: true, label: what }); ok(`${what}: every screen agrees after Undo`, b.ok, b.diffs.slice(0, 4));
  };
  const done = (profile, gifts, n = 1) => ({ pledge: "fulfilled", profile, list: "", installments: "paid,paid", gifts, thanks: FINISHED(n) });
  // An answer that isn't an open installment of theirs marks nothing, and she is asked again.
  const wrong = async () => {
    const o = await pledged("bad", 1), foreign = await pledged("far"), cal = await person(o.tok, "Cal Hart");
    await q("INSERT INTO pledges (id,org_id,donor_id,amount,status) VALUES ($1,$2,$3,100,'open')", ["p_cal270", o.id, cal]);
    await q("INSERT INTO pledge_installments (id,org_id,pledge_id,seq,due_date,amount) VALUES ('pi_cal270',$1,'p_cal270',1,$2,100)", [o.id, dayOffset(5)]);
    const start = [await stand(o), await stand(foreign)];
    for (const [what, id] of [["paid already", o.inst[0]], ["another person's", "pi_cal270"], ["another organization's", foreign.inst[0]]]) {
      const body = slip(o, [["Ada Lane", 95, { donorId: o.person, installmentId: id }]]), line = (await api("POST", "/deposits/plan", o.tok, body)).body.lines[0], r = await press(o, body);
      same(`an installment that is ${what}: she is asked again, and shown the next one`, [line.state, line.needs.split(" ").slice(0, 5).join(" "), line.nearInstallmentId, r.status], ["needs_you", id === "pi_cal270" ? "This is within ten per" : "That installment has been paid", o.inst[1], 409]);
    }
    same("…and nothing is marked", [await stand(o), await stand(foreign), (await q("SELECT 1 FROM pledge_installments WHERE id='pi_cal270' AND paid_gift_id IS NULL")).length], [...start, 1]);
    const p = await pledged("ask"), ask = async res => (await api("POST", "/deposits/plan", p.tok, slip(p, [95, 95].map((a, i) => ["Ada Lane", a, { donorId: p.person, ...res[i] }])))).body.lines.map(l => [l.state, l.nearInstallmentId || l.installmentId]);
    same("two near checks: each line is offered its own installment", await ask([{}, {}]), [["needs_you", p.inst[0]], ["needs_you", p.inst[1]]]);
    same("…the first answered, the next is offered the second", await ask([{ installmentId: p.inst[0] }, {}]), [["placed", p.inst[0]], ["needs_you", p.inst[1]]]);
    same("…the same one named twice pays it once", await ask([{ installmentId: p.inst[0] }, { installmentId: p.inst[0] }]), [["placed", p.inst[0]], ["needs_you", p.inst[1]]]);
    same("…a separate gift pays none", (await ask([{ installmentId: null }, {}]))[0], ["placed", null]);
    // An answer she changed: the line keeps what she said before, and it holds nothing any more.
    const one = await pledged("chg", 1), bea = await person(one.tok, "Bea Moss"), I = one.inst[1];
    const then = async (first, second = [100]) => (await api("POST", "/deposits/plan", one.tok, slip(one, [["Ada Lane", 95, { donorId: one.person, installmentId: I, ...first }], ["Ada Lane", second[0], { donorId: one.person }]]))).body.lines.map(l => [l.state, l.installmentId || l.nearInstallmentId || null, l.pledgeId || null]);
    same("the first line changed to Not a gift: the next check still pays the pledge", await then({ notAGift: true }), [["not_a_gift", null, null], ["placed", I, one.pledge]]);
    same("…changed to somebody else: theirs is an ordinary gift, nothing untrue is said, and the next check still pays the pledge", await then({ donorId: bea }), [["placed", null, null], ["placed", I, one.pledge]]);
    same("…left as it was: it pays the pledge, and the next check is a gift of its own", await then({}), [["placed", I, one.pledge], ["placed", null, null]]);
  };
  // The pledge is finished by a second slip, and then the first is undone: the letter that waits can't say they finished it.
  const reopened = async (tag, what, first, second, letter) => {
    const o = await pledged(tag, 0, first === 100 ? 3 : 2), lines = (xs, from) => slip(o, xs.map((a, i) => ["Ada Lane", a, { donorId: o.person, installmentId: o.inst[from + i] }]));
    const a = await press(o, lines([first], 0)), b = await press(o, lines(second, 1)), was = await stand(o), u = await undo(o, a.body.id); await settle(o);
    const now = await stand(o);
    same(`${what}: finished, and then open again with a letter that is true`, [a.status, b.status, was.pledge, was.thanks.split(" for ")[0], u.status, now.pledge, now.thanks], [201, 201, "fulfilled", "Thank you", 200, "open", letter]);
    const t = await assertSurfacesAgree(o.id, { token: o.tok, q, soft: true, label: what }); ok(`${what}: every screen agrees`, t.ok, t.diffs.slice(0, 4));
  };
  // Typed on the pledge, both the same day: the last one's letter is about the pledge. Part of it given back: the pledge is open, and the letter thanks for what is left.
  const back = async (o, amount, cents) => { const g = (await q("SELECT id FROM gifts WHERE org_id=$1 AND amount=$2 ORDER BY created_at DESC LIMIT 1", [o.id, amount]))[0]; const r = await api("POST", `/gifts/${g.id}/refund`, o.tok, { amount: cents, reason: "Asked for it" }); await settle(o); return { status: r.status, id: g.id }; };
  const undone = async (o, giftId) => { const [rf] = await q("SELECT id FROM gifts WHERE org_id=$1 AND refund_of=$2", [o.id, giftId]), u = await api("POST", `/refunds/${rf.id}/undo`, o.tok, { reason: "A mistake" }); await settle(o); return u.status; };
  const refunded = async () => {
    const o = await pledged("ref"), typed = async a => { await api("POST", `/donors/${o.person}/gifts`, o.tok, { amount: a, date: dayOffset(0), paymentMethod: "Check", fundId: o.fund, pledgeId: o.pledge }); await settle(o); };
    await typed(90); await typed(110); const was = (await stand(o)).thanks, r = await back(o, 110, 40), now = await stand(o), N = "Thank you for your first gift of $90 for 1";
    same("a finished pledge, then part of the last payment refunded: open again, each payment with one letter, for what is left of it", [was, r.status, now.pledge, now.thanks], [`${N}; ${FINISHED(1)}`, 201, "open", `${N}; Thank you for your gift of $70 for 1`]);
    same("…that refund undone: finished again, and the letter says so again", [await undone(o, r.id), (await stand(o)).pledge, (await stand(o)).thanks], [200, "fulfilled", was]);
  };
  // Two checks on one slip finish it with one letter, and the letter's own gift is given back whole.
  const refundedWhole = async () => {
    const o = await pledged("rfw"); await press(o, slip(o, [105, 95].map((a, i) => ["Ada Lane", a, { donorId: o.person, installmentId: o.inst[i] }])));
    const was = (await stand(o)).thanks, r = await back(o, 95, 95), now = await stand(o), [t] = await q("SELECT body FROM thank_you_drafts WHERE org_id=$1", [o.id]);
    same("two checks finish a pledge and the last is refunded in full: open again, and the letter thanks for the other alone", [was, r.status, now.pledge, /Thank you for your [a-z ]*gift of \$105 on/.test(t.body), /\$95|\$0|finishing/.test(t.body)], [FINISHED(2), 201, "open", true, false]);
    const c = await assertSurfacesAgree(o.id, { token: o.tok, q, soft: true, label: "refunded in full" }); ok("…every screen agrees", c.ok, c.diffs.slice(0, 4));
    same("…that refund undone: finished again, one letter for both", [await undone(o, r.id), (await stand(o)).pledge, (await stand(o)).thanks], [200, "fulfilled", was]);
  };
  // FIX-301 beside it: a pledge paid partly in stock never says its figure. Two checks on one slip finish it, and a third that day is another gift.
  const withStock = async () => {
    const o = await pledged("stk", 0, 3); await give(o.tok, o.person, { amount: 100, type: "stock", paymentMethod: "Stock", property_description: "40 shares of ACME", stock_shares: 40, stock_ticker: "ACME", date: dayOffset(-60), fundId: o.fund, pledgeId: o.pledge });
    await settle(o); await q("DELETE FROM thank_you_drafts WHERE org_id=$1", [o.id]);
    const said = async () => (await q("SELECT body, cardinality(also_gift_ids) AS n FROM thank_you_drafts WHERE org_id=$1 ORDER BY body", [o.id])).map(t => `${(t.body.match(/Thank you for.*? on /) || ["?"])[0].replace(/ on $/, "")} for ${1 + t.n}`).join("; ");
    const shown = async () => { const r = (await api("GET", "/thank-yous", o.tok)).body; return [...(r.drafts || []), ...((r.before || {}).drafts || [])].map(t => (t.body.match(/Thank you for.*? on /) || ["?"])[0].replace(/ on $/, "")).sort().join("; "); };
    await press(o, slip(o, [33, 105, 95].map(a => ["Ada Lane", a, a === 33 ? { donorId: o.person, pledgeId: null } : { donorId: o.person, installmentId: o.inst[a === 105 ? 1 : 2] }]))); await settle(o);
    const WITH = "Thank you for finishing your pledge with your gifts of $105 and $95", OTHER = "Thank you for your gift of $33";
    same("a pledge paid partly in stock, finished by two checks: one letter names them both and never the pledge's figure, and the day's other gift has its own", [(await stand(o)).pledge, await said(), await shown()], ["fulfilled", `${WITH} for 2; ${OTHER} for 1`, `Thank you for finishing your pledge with your gifts of $95 and $105; ${OTHER}`]);
    const c = await assertSurfacesAgree(o.id, { token: o.tok, q, soft: true, label: "paid partly in stock" }); ok("…every screen agrees", c.ok, c.diffs.slice(0, 4));
    const r = await back(o, 95, 95);
    same("…the last refunded in full: the pledge is open, and that letter thanks for the other check alone", [r.status, (await stand(o)).pledge, await said()], [201, "open", `Thank you for your gift of $105 for 2; ${OTHER} for 1`]);
    same("…that refund undone: finished again, and the letter says so again", [await undone(o, r.id), (await stand(o)).pledge, await said()], [200, "fulfilled", `${WITH} for 2; ${OTHER} for 1`]);
  };
  const typedFirst = async () => {
    const o = await pledged("typ", 1); await give(o.tok, o.person, { amount: 33, date: dayOffset(0), paymentMethod: "Check", fundId: o.fund }); await settle(o);
    await press(o, slip(o, [["Ada Lane", 100, { donorId: o.person }]]));
    same("a check typed earlier that day: it and the finished pledge each have one letter", (await stand(o)).thanks, `Thank you for your gift of $33 for 1; ${FINISHED(1)}`);
  };
  await Promise.all([wrong(),
    paid("near", "$95 and \"It is that installment\"", { lines: [95], answers: [0], want: { pledge: "open", profile: "95,105", list: "95,105", installments: "paid,open", gifts: "95", thanks: "" } }),
    paid("over", "$105 for the last one", { before: 1, lines: [105], answers: [1], want: done("205,0", "100,105") }),
    paid("both", "two $100 checks on one slip", { lines: [100, 100], want: done("200,0", "100,100", 2) }),
    paid("last", "$100 for the last one", { before: 1, lines: [100], want: done("200,0", "100,100"), typed: true }),
    // Another gift of the same day has a letter of its own; the one for the pledge is left as it is.
    paid("more", "the last one with another check beside it", { before: 1, lines: [100, 33], want: { ...done("200,0", "100,100,33 off the pledge"), thanks: `${FINISHED(1)}; Thank you for your gift of $33 for 1` } }),
    paid("less", "another check first, then the last one", { before: 1, lines: [33, 100], want: { ...done("200,0", "100,33 off the pledge,100"), thanks: `${FINISHED(1)}; Thank you for your gift of $33 for 1` } }),
    paid("amid", "another check first, then two that finish it", { lines: [33, 100, 100], want: { ...done("200,0", "33 off the pledge,100,100", 2), thanks: `${FINISHED(2)}; Thank you for your gift of $33 for 1` } }),
    typedFirst(), refunded(), refundedWhole(), withStock(), reopened("re1", "the first of two slips undone", 95, [105], "Thank you for your first gift of $105 for 1"),
    reopened("re2", "the first of two slips undone, the second with two checks", 100, [105, 95], "Thank you for your gifts of $105 for 2"),
  ]);
}

// ── A membership a slip renewed ─────────────────────────────────────────────
const member = async (tag, ends, sweep = true) => {
  const o = await org("m" + tag), l = await api("POST", "/membership-levels", o.tok, { name: "Friend", price: 100, fmv: 30, term: "12_months", benefits: ["Two tickets"] });
  o.person = await person(o.tok, "Ada Lane", { email: `adam${tag}@camp.test` });
  await api("POST", `/donors/${o.person}/memberships`, o.tok, { levelId: l.body.id || l.body.level.id, startsOn: dayOffset(-300), paid: false });
  await q("UPDATE memberships SET starts_on=$2, joined_on=$2, expires_on=$3 WHERE org_id=$1", [o.id, dayOffset(ends - 365), dayOffset(ends)]);
  if (sweep) await api("POST", "/memberships/run-sweep", o.tok, {});
  if (ends < 0) await q("UPDATE memberships SET status_changed_on=$2 WHERE org_id=$1", [o.id, dayOffset(ends + 1)]);   // the check runs daily, so it saw them the day after
  await settle(o); return o;
};
const rows = async o => ({ terms: (await q("SELECT to_jsonb(m) - 'updated_at' AS r FROM memberships m WHERE org_id=$1 ORDER BY starts_on", [o.id])).map(x => x.r), reminders: (await q("SELECT id, closed_at IS NULL AS open FROM threads WHERE org_id=$1 ORDER BY id", [o.id])) });
const dates = async o => (await q("SELECT status || ' to ' || expires_on::text AS t FROM memberships WHERE org_id=$1 ORDER BY starts_on", [o.id])).map(x => x.t).join(", ");
async function memberChecks() {
  const LINE = [["Ada Lane", 100]], renewed = async o => (await q("SELECT quid_pro_quo_value::float AS v FROM gifts WHERE org_id=$1", [o.id])).map(g => g.v);
  const back = async (tag, what, ends, sweep) => {
    const o = await member(tag, ends, sweep), before = await rows(o), r = await press(o, slip(o, LINE));
    same(`${what}: the slip renews it`, [r.status, (await dates(o)).split(", ").length, await renewed(o)], [201, 2, [30]]);
    const asks = await box(o, r.body.id), u = await undo(o, r.body.id); await settle(o);
    same(`${what}: both sentences say it goes back`, [asks, said(u)], ["Undo removes 1 gift, 1 timeline line, and 1 membership goes back to the term before. It sends nothing and starts nothing.", "Undone. 1 gift removed. 1 membership is back to the term before. Nothing was sent. Nothing else was touched."]);
    same(`${what}: the member's rows are as they were before the slip`, await rows(o), before);
    const again = await press(o, slip(o, LINE));
    same(`${what}: recorded again, it renews once, with what the benefits are worth`, [again.status, (await dates(o)).split(", ").length, await renewed(o)], [201, 2, [30]]);
  };
  const changed = async (tag, what, change) => {
    const o = await member(tag, 10), r = await press(o, slip(o, LINE)), [m] = await q("SELECT id FROM memberships WHERE org_id=$1 AND status='active'", [o.id]);
    await change(o, m.id); await settle(o);
    const before = await dates(o), KEPT = "Ada Lane's membership was changed since, so it stays as it is.", asks = await box(o, r.body.id), u = await undo(o, r.body.id);
    same(`${what}: it stays, and both sentences say so`, [asks, said(u), await dates(o)], [`Undo removes 1 gift, 1 timeline line. ${KEPT} It sends nothing and starts nothing.`, `Undone. 1 gift removed. ${KEPT} Nothing was sent. Nothing else was touched.`, before]);
  };
  // Renew pressed while Undo is taking the new term away: this connection holds the member's turn, Undo waits for it, and then Renew.
  const pressedWhile = async () => {
    const o = await member("f", 10), r = await press(o, slip(o, LINE)), [m] = await q("SELECT id FROM memberships WHERE org_id=$1 AND status='active'", [o.id]), hold = new Client({ connectionString: DB, ssl: false }); await hold.connect();
    try {
      await hold.query("BEGIN"); await hold.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`membership:${o.id}:${o.person}`]);
      const u = undo(o, r.body.id); await sleep(700);
      const n = api("POST", `/memberships/${m.id}/renew`, o.tok, { paymentMethod: "Check" }); await sleep(700); await hold.query("COMMIT");
      const [un, re] = [await u, await n]; await settle(o);
      same("Renew pressed as Undo takes the term away: it is told so in words, and nothing is written", [un.status, re.status, /just taken back/.test(said(re) || ""), (await dates(o)).split(", ").length, (await renewed(o)).length], [200, 409, true, 1, 0]);
    } finally { await hold.end(); }
  };
  // Stopped right after the gifts and the term went, and pressed again: it says all of it, what went before the stop too.
  const cutAfter = async () => {
    const o = await member("g", 10), r = await press(o, slip(o, LINE)), d = await breakable("cutg270");
    try {
      const { token } = (await d.post("/auth/login", { email: `${o.id}@fleet.test`, password: PASSWORD })).body;
      d.arm({ after: "DELETE FROM gifts WHERE org_id" });
      const u = await d.post(`/imports/${r.body.id}/reverse`, {}, token); ok("an Undo cut off as the gifts go: the server was stopped there", u.status === "no answer" && await d.died(), u);
    } finally { await d.end(); }
    const u = await undo(o, r.body.id);
    same("…pressed again, it still says the gift and the membership", [u.status, said(u)], [200, "Undone. 1 gift removed. 1 membership is back to the term before. Nothing was sent. Nothing else was touched."]);
  };
  await Promise.all([pressedWhile(), cutAfter(), back("a", "a member due in ten days, with a reminder open", 10), back("b", "a member due in ten days, no reminder yet", 10, false), back("c", "a member five days into grace", -5),
    changed("d", "a new term canceled since", (o, id) => api("POST", `/memberships/${id}/cancel`, o.tok, { when: "today" })),
    changed("e", "a new term renewed again since", (o, id) => api("POST", `/memberships/${id}/renew`, o.tok, { paymentMethod: "Check" }))]);
}

// A server of this file's own, its emails read at a stand-in mail service: fn(w, mail).
async function withMail(tag, fn) {
  const mail = [];
  const sink = http.createServer((req, res) => { let b = ""; req.on("data", c => { b += c; }); req.on("end", () => { try { mail.push(...[].concat(JSON.parse(b))); } catch { /* not mail */ } res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ id: "m" + mail.length })); }); });
  await new Promise(r => sink.listen(0, r));
  try { const w = await breakable(tag, `http://localhost:${sink.address().port}`); try { return await fn(w, mail); } finally { await w.end(); } } finally { sink.closeAllConnections(); sink.close(); }
}
async function fix270Checks() {
  const only = process.env.FIX270_ONLY;   // emails, pledges or members, while working on it
  if (!only || only === "emails") await withMail("mail270", emailChecks);
  if (!only || only === "pledges") await pledgeChecks();
  if (!only || only === "members") await memberChecks();
}
module.exports = { fix270Checks, emailKit, withMail, org, member, rows, dates, settle, said, same, slip, press, NONE, STARTED, BOTH };
