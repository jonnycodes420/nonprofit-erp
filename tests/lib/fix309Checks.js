// tests/lib/fix309Checks.js · FIX-309, run by tests/stripe-disputes.test.js §7. A GIFT STRIPE TOOK BACK ASKS FOR NO THANK-YOU.
//
// Each case is a made-up person with $120 gifts typed in the app, Stripe's own signed message, and then what is asked of the
// staff: the open step and tasks, the shared draft, the timeline. FIX309=a,b runs some of them.
// RED ON MAIN: a, b, c, d, f, g, j, k, l, m, o, p, r, s, t, u, v, w, x. Which check goes red for each part taken out: docs/history/FIX-309.md.
"use strict";
const crypto = require("crypto");
const { dayOffset, testNow } = require("../clock");
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (f, ms = 15000) => { for (const t = performance.now(); performance.now() - t < ms; await sleep(50)) { const v = await f(); if (v) return v; } return null; };
const GIVEN = "The thank-you for this gift was cancelled: the gift was given back.", BANK = "The thank-you for this gift was cancelled: the bank took the gift back.";

async function fix309({ ok, q, api, login, base, secret, stripe }) {
  const tag = crypto.randomBytes(3).toString("hex"), ORG = `org_fix309_${tag}`, ACCT = `acct_${ORG}`;
  const one = async (s, p) => (await q(s, p))[0] || null;
  let n = 0;
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,timezone_confirmed_at,stripe_account_id,stripe_connected,emails_enabled,receipts_enabled,receipt_address,onboarded_at,created_at)
           VALUES ($1,'Thanks Fixture',$2,1,'active','team','America/New_York',NOW(),$3,true,true,true,'12 Quay Street, Saltmarsh, ME 04101',NOW()-INTERVAL '90 days',NOW()-INTERVAL '90 days')`, [ORG, ORG.replace(/_/g, "-"), ACCT]);
  await q("INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Rae Dunn','admin')", [`u_${ORG}`, ORG, `${ORG}@staff.test`, require("bcryptjs").hashSync("loadtest1234", 4)]);
  const tok = await login(`${ORG}@staff.test`, "loadtest1234");
  const post = (type, obj) => {
    const payload = JSON.stringify({ id: `evt_${tag}_${++n}`, object: "event", type, account: ACCT, data: { object: obj } }), t = Math.floor(testNow() / 1000);
    return fetch(`${base}/stripe/webhook`, { method: "POST", body: payload, headers: { "Content-Type": "application/json", "stripe-signature": `t=${t},v1=${crypto.createHmac("sha256", secret).update(`${t}.${payload}`).digest("hex")}` } }).then(r => r.status);
  };
  const back = (g, cents = 12000) => post("charge.refunded", { id: `ch_${g.id}`, object: "charge", payment_intent: g.pi, amount: 12000, amount_refunded: cents });
  const dispute = (g, status) => post(status === "lost" ? "charge.dispute.closed" : status === "won" ? "charge.dispute.funds_reinstated" : "charge.dispute.created", stripe.put({ id: `dp_${g.id}`, object: "dispute", payment_intent: g.pi, charge: `ch_${g.id}`, status, reason: "fraudulent", amount: 12000 }));
  const person = async (name, more = {}) => (await api("POST", "/donors", tok, { name, email: `${name.toLowerCase().replace(/\W+/g, ".")}.${++n}@giver.test`, ...more })).body.id;
  const gift = async (d, day = 0, amount = 120) => {
    const r = await api("POST", `/donors/${d}/gifts`, tok, { amount, date: dayOffset(day), paymentMethod: "Card", idempotencyKey: `${tag}${++n}` }), id = (r.body.gift || r.body).id, pi = `pi_${id}`;
    if (!id) throw new Error(`no gift: ${JSON.stringify(r)}`);
    await q("UPDATE gifts SET stripe_payment_id=$2 WHERE id=$1", [id, pi]);
    await until(async () => (await one("SELECT COUNT(*)::int n FROM job_queue WHERE org_id=$1 AND status IN ('queued','running') AND name<>'handler:scores'", [ORG])).n === 0);
    return { id, d, pi };
  };
  const step = d => one("SELECT * FROM threads WHERE org_id=$1 AND donor_id=$2 AND closed_at IS NULL", [ORG, d]);
  const open = d => q("SELECT id, title, source_gift_id FROM tasks WHERE org_id=$1 AND donor_id=$2 AND voided_at IS NULL AND COALESCE(done,0)=0 AND title NOT LIKE 'Payment disputed%'", [ORG, d]);
  const lines = async d => (await q("SELECT note, created_by, logged_by_name FROM interactions WHERE org_id=$1 AND donor_id=$2 AND (note LIKE '%thank-you for this gift%' OR note LIKE '%this gift started%') ORDER BY created_at", [ORG, d]));
  // Nothing of it is left: a refund in full in Stripe or a delete takes the row away; a lost dispute leaves it, with what the bank took under it (FIX-207).
  const gone = async g => !(await one("SELECT 1 FROM gifts x WHERE x.id=$1 AND NOT (x.refunded_in_full AND x.dispute_status='lost' AND (SELECT SUM(amount) FROM gifts y WHERE y.id=x.id OR y.refund_of=x.id) = 0)", [g.id]));
  const see = async g => ({ gone: await gone(g), step: await step(g.d), tasks: await open(g.d), lines: await lines(g.d) });
  const quiet = (r, line) => r.gone && !r.step && !r.tasks.length && r.lines.length === (line ? 1 : 0) && (!line || (r.lines[0].note === line && r.lines[0].created_by === "system:stripe-webhook" && !!r.lines[0].logged_by_name));
  const asked = async g => !!(await step(g.d)) && (await open(g.d)).length === 1;
  // The database refuses `table` while fn runs.
  const refuse = async (table, fn) => {
    await q("CREATE OR REPLACE FUNCTION f309_no() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'planted' USING ERRCODE='check_violation'; END $$");
    await q(`CREATE TRIGGER f309_no BEFORE UPDATE ON ${table} FOR EACH ROW WHEN (NEW.org_id = '${ORG}') EXECUTE FUNCTION f309_no()`);
    try { return await fn(); } finally { await q(`DROP TRIGGER f309_no ON ${table}`); }
  };

  // The gift's own lock held, as a slow save holds it, while fn starts its calls; at(n) answers once n of them wait for it.
  const WAITS = "locktype='advisory' AND NOT granted AND objid::bigint = (hashtext($1)::bigint & 4294967295) AND database = (SELECT oid FROM pg_database WHERE datname=current_database())";
  const whileHeld = async (g, fn) => {
    const c = new (require("pg").Client)({ connectionString: process.env.DATABASE_URL }), key = `gift:${g.id}`; await c.connect();
    try {
      await c.query("SELECT pg_advisory_lock(hashtext($1))", [key]);
      const at = async n => { if (!(await until(async () => (await one(`SELECT COUNT(*)::int n FROM pg_locks WHERE ${WAITS}`, [key])).n >= n))) throw new Error(`${n} calls never waited for ${key}`); };
      const calls = await fn(at); await c.query("SELECT pg_advisory_unlock(hashtext($1))", [key]); return await Promise.all(calls);
    } finally { await c.end(); }
  };
  const money = async (g, d) => ({ ...(await one("SELECT COALESCE(SUM(c),0)::float/100 AS back, COUNT(*)::int AS facts FROM (SELECT cents AS c FROM gift_refund_facts WHERE org_id=$1 AND gift_id=$2 AND reversed_at IS NULL UNION ALL SELECT -amount*100 FROM gifts WHERE org_id=$1 AND refund_of=$2) z", [ORG, g.id])),
    said: (await one("SELECT COUNT(*)::int n FROM interactions WHERE org_id=$1 AND donor_id=$2 AND note LIKE 'Dispute lost%'", [ORG, d])).n, total: Number((await one("SELECT total_giving t FROM donors WHERE id=$1", [d])).t) });

  const cases = {
    async a() {
      const g = await gift(await person("Ada Lane")), was = await asked(g);
      await back(g); const r = await see(g);
      ok("a refunded in full in Stripe: no step, no task, and the timeline says why", was && quiet(r, GIVEN), { was, r });
      await back(g); ok("a told twice: still one line", quiet(await see(g), GIVEN), await see(g));
    },
    async b() {
      const g = await gift(await person("Eve Park")), was = await asked(g);
      await dispute(g, "needs_response"); ok("b while the bank decides, the thank-you stays", was && await asked(g));
      await dispute(g, "lost"); await dispute(g, "lost"); const r = await see(g);
      ok("b lost to a dispute, told twice: no step, no task, one line", quiet(r, BANK), r);
    },
    async c() {
      const g = await gift(await person("Dot Hale")); await back(g, 4000); const r = await see(g);
      ok("c $40 of $120 back in Stripe: the thank-you stays, for this gift, and no line", !r.gone && r.step && r.step.opening_gift_id === g.id && r.tasks.length === 1 && !r.lines.length, r);
      await back(g, 12000); ok("c the other $80 back as well: it goes", quiet(await see(g), GIVEN), await see(g));
    },
    async d() {
      const d = await person("Bea Moss"), g1 = await gift(d), g2 = await gift(d, 0, 80); await back(g1); const r = await see(g1);
      const dr = await q("SELECT gift_id, also_gift_ids FROM thank_you_drafts WHERE org_id=$1 AND donor_id=$2 AND sent_at IS NULL AND skipped_at IS NULL", [ORG, d]);
      ok("d two gifts on one day, the first given back: the step and the draft are the second's", r.gone && r.step && r.step.opening_gift_id === g2.id && r.tasks.length === 1 && r.tasks[0].source_gift_id === g2.id && !r.lines.length
        && dr.length === 1 && dr[0].gift_id === g2.id && !(dr[0].also_gift_ids || []).includes(g1.id), { r, dr });
      await back(g2); ok("d and then the second: nobody is asked", quiet(await see(g2), GIVEN), await see(g2));
    },
    async e() {
      const d = await person("Cy Dale"), g1 = await gift(d, -4), g2 = await gift(d, 0); await back(g2); const r = await see(g2);
      ok("e the newer of two gifts given back: the older one's step isn't touched", r.gone && r.step && r.step.opening_gift_id === g1.id && r.tasks.length === 1, r);
    },
    async f() {
      const d = await person("Fay North"), g1 = await gift(d, -4), g2 = await gift(d, 0), s = await step(d); await back(g1); const r = await see(g1);
      ok("f the older of two gifts on different days given back: its step stays, for the newer one", s.opening_gift_id === g1.id && r.gone && r.step && r.step.id === s.id && r.step.opening_gift_id === g2.id && r.tasks.length === 1 && r.tasks[0].source_gift_id === g2.id && !r.lines.length, r);
    },
    async g() {
      const d = await person("Gil West"), g1 = await gift(d, -4), g2 = await gift(d, 0); await q("UPDATE gifts SET thanked_at=NOW(), acknowledgement_sent=true WHERE id=$1", [g1.id]);   // ACK-READ-OK: a thanked gift, made up
      const s = await step(d); await back(g2); const r = await see(g2);
      ok("g the first gift is thanked, and the one its step still waited for is given back: the step closes", s && s.opening_gift_id === g1.id && quiet(r, GIVEN), { s, r });
    },
    async h() {
      const g = await gift(await person("Hal Reed")), s = await step(g.d); await api("PUT", `/threads/${s.id}`, tok, { label: "Call about the spring gala" });
      const typed = await api("POST", "/tasks", tok, { title: "Ask about her garden", due: dayOffset(3), donorId: g.d }); await back(g); const r = await see(g);
      ok("h a step and a task a person wrote stay", typed.status === 201 && r.gone && r.step && r.step.id === s.id && r.tasks.map(t => t.title).sort().join() === "Ask about her garden,Call about the spring gala", r);
    },
    async i() {
      const g = await gift(await person("Ivy Cole")), s = await step(g.d), t = (await open(g.d))[0]; await api("POST", `/threads/${s.id}/done`, tok, { thanks: "elsewhere" }); await back(g);
      const [after, r] = [await one("SELECT done, voided_at FROM tasks WHERE id=$1", [t.id]), await see(g)];
      ok("i a thank-you already done stays done, and nothing says it was cancelled", r.gone && after.done === 1 && !after.voided_at && !r.lines.length, { after, r });
    },
    async j() {
      const j = await api("POST", "/journeys", tok, { name: "Welcome", trigger: "first_gift", enabled: true, steps: [{ type: "thank", label: "Call to say thank you", offsetDays: 2 }, { type: "send", label: "Send a note", offsetDays: 7 }] });
      const g = await gift(await person("Jo Finch", { phone: "617-555-0142" })), s = await step(g.d); await back(g); const r = await see(g), p = await one("SELECT status, end_reason FROM cultivation_plans WHERE org_id=$1 AND donor_id=$2", [ORG, g.d]);
      ok("j the journey a first gift started ends with it", j.status === 201 && s && s.next_step_label === "Call to say thank you" && p && p.status === "abandoned" && p.end_reason === "gift_deleted"
        && quiet(r, `${GIVEN} The journey it started (Welcome) was stopped.`), { s, p, r });
      const off = await api("PATCH", `/journeys/${(j.body.template || j.body.journey || j.body).id}`, tok, { enabled: false }); if (off.status !== 200) throw new Error(JSON.stringify([j.body, off]));
    },
    async k() {
      for (const table of ["threads", "tasks"]) {
        const g = await gift(await person(`Kit Marsh ${table}`));
        const [a, b] = await refuse(table, async () => [await back(g), await see(g)]);
        ok(`k ${table} refuses: Stripe is asked to tell the refund again, and nothing was saved`, a === 500 && !b.gone && b.tasks.length === 1 && !b.lines.length, { a, b });
        await back(g); ok(`k ${table}: told again, it is done`, quiet(await see(g), GIVEN), await see(g));
        const g2 = await gift(await person(`Kay Marsh ${table}`)), c = await refuse(table, () => dispute(g2, "lost")), still = await see(g2); await dispute(g2, "lost");
        ok(`k ${table}: the same for a lost dispute`, c === 500 && !still.gone && still.tasks.length === 1 && quiet(await see(g2), BANK), { c, still });
      }
    },
    async l() {   // the delete runs the same function, and its Undo puts back what it moved
      const d = await person("Lou Hart"), g1 = await gift(d, -4), g2 = await gift(d, 0); await api("DELETE", `/gifts/${g1.id}`, tok); const s = await step(d);
      const u = await api("POST", `/gifts/${g1.id}/restore`, tok, {}), s2 = await step(d);
      ok("l a person's delete keeps the step for the other gift too, and Undo gives it back", s && s.opening_gift_id === g2.id && u.status === 200 && s2 && s2.id === s.id && s2.opening_gift_id === g1.id, { s, u: u.body, s2 });
      const d3 = await person("Lyn Hart"), a = await gift(d3, -4), b = await gift(d3, 0); await q("UPDATE gifts SET thanked_at=NOW(), acknowledgement_sent=true WHERE id=$1", [a.id]);   // ACK-READ-OK: a thanked gift, made up
      const del = await api("DELETE", `/gifts/${b.id}`, tok), none = await step(d3); await api("POST", `/gifts/${b.id}/restore`, tok, {});
      ok("l and closes a step nothing waits for any more; Undo opens it, with its task", del.body.voidedTasks === 1 && !none && !!(await step(d3)) && (await open(d3)).length === 1, { del: del.body, none });
    },
    async m() {
      const g = await gift(await person("May Ross")), s = await step(g.d);
      await q("UPDATE threads SET next_step_label='Call to thank for the $120 gift', next_step_type='thank' WHERE id=$1", [s.id]); const g2 = await gift(g.d, 0, 40); await back(g); const r = await see(g);
      ok("m a step that named the gift's amount doesn't name it for the other gift", r.step && r.step.opening_gift_id === g2.id && r.step.next_step_label === "Call to thank them" && r.tasks[0].title === "Call to thank them", r);
    },
    async p() {   // a booked meeting took the step's place, and is then called off
      const g = await gift(await person("Pia Stone")), s = await step(g.d), ev = `ev_${tag}`;
      await q("INSERT INTO calendar_events (id,org_id,owner_user_id,provider,provider_event_id,title,starts_at,ends_at,person_ids,created_by) VALUES ($1,$2,$3,'steward',$1,'Coffee',NOW()+INTERVAL '5 days',NOW()+INTERVAL '121 hours',$4,'system:test')", [ev, ORG, `u_${ORG}`, [g.d]]);
      const ME = { type: s.next_step_type, label: s.next_step_label, due: s.due_date, time: null };
      await q("UPDATE threads SET next_step_type='meeting', next_step_label='Meeting: Coffee', calendar_event_id=$2 WHERE id=$1", [s.id, ev]);
      await q(`INSERT INTO meeting_effects (id,org_id,calendar_event_id,donor_id,day,thread_id,thread_created,prev_step,moved_steps,created_by,created_by_name) VALUES ($1,$2,$3,$4,$5,$6,false,$7::jsonb,'[]'::jsonb,'system:test','t')`,
        [`me_${tag}`, ORG, ev, g.d, dayOffset(5), s.id, JSON.stringify(ME)]);
      await back(g); const kept = await step(g.d);
      const off = await api("POST", `/calendar/events/${ev}/cancel`, tok, {}), after = await step(g.d);
      ok("p a meeting that took the step's place stays; called off, the old thank-you doesn't come back", kept && kept.next_step_type === "meeting" && off.status === 200 && !after, { kept, off: off.body, after });
    },
    async r() {   // two of one person's gifts at the same moment, and one thanked as the other goes
      // Each pauses with its own gift held, so without the person held first a delete and a refund would each wait for the other's (a deadlock).
      await q("CREATE OR REPLACE FUNCTION f309_slow() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_sleep(0.3); RETURN NEW; END $$");
      await q(`CREATE TRIGGER f309_slow BEFORE INSERT ON gift_refund_facts FOR EACH ROW WHEN (NEW.org_id = '${ORG}') EXECUTE FUNCTION f309_slow()`);
      for (let i = 0; i < 4; i++) {
        const d = await person(`Rob Vale ${"ABCD"[i]}`), g1 = await gift(d, -4), g2 = await gift(d, 0, 80);
        const off = [back, y => dispute(y, "lost"), y => api("DELETE", `/gifts/${y.id}`, tok).then(x => x.status)][Math.min(i, 2)];
        const a = await Promise.all([back(g1), off(g2)]); for (const [x, g, f] of [[a[0], g1, back], [a[1], g2, off]]) if (x !== 200) await f(g);
        const r = await see(g1); ok(`r two gifts of one person taken back at once (${i + 1}): nobody is asked`, a.join() === "200,200" && r.gone && await gone(g2) && !r.step && !r.tasks.length, { a, r });
      }
      await q("DROP TRIGGER f309_slow ON gift_refund_facts");
      for (let i = 0; i < 4; i++) {
        const d = await person(`Rea Vale ${"ABCD"[i]}`), g1 = await gift(d, -4), g2 = await gift(d, 0, 80);
        const dr = await one("SELECT id FROM thank_you_drafts WHERE org_id=$1 AND (gift_id=$2 OR $2=ANY(also_gift_ids)) AND sent_at IS NULL", [ORG, g2.id]), [a, b] = await Promise.all([back(g1), api("POST", `/thank-yous/${dr && dr.id}/sent`, tok, {})]);
        if (a !== 200) await back(g1); const t = await one("SELECT thanked_at FROM gifts WHERE id=$1", [g2.id]), r = await see(g1);
        ok(`r one thanked as the other is given back (${i + 1}): nobody is asked again`, a === 200 && b.status === 200 && r.gone && t.thanked_at && !r.step && !r.tasks.length, { a, b: b.status, body: b.body, t, r });
      }
    },
    async s() {   // the same lost dispute told twice, both waiting for the gift; then won back
      const g = await gift(await person("Sam Reeve")), rc = await api("POST", `/gifts/${g.id}/receipt`, tok, { send: false });
      const a = await whileHeld(g, async at => { const x = [dispute(g, "lost"), dispute(g, "lost")]; await at(2); return x; }), r = await see(g), m = await money(g, g.d);
      ok("s a lost dispute told twice at once is taken off once: $120 back, one line, the person at $0", a.join() === "200,200" && quiet(r, BANK) && m.back === 120 && m.facts === 1 && m.said === 1 && m.total === 0, { a, m, r });
      await dispute(g, "won");
      const rec = await q("SELECT voided_at, gift_id FROM receipts WHERE org_id=$1 AND donor_id=$2", [ORG, g.d]), m2 = await money(g, g.d);
      ok("s won back later: the gift is on file, its receipt stands, and nothing is refunded", rc.status < 300 && rec.length === 1 && !rec[0].voided_at && rec[0].gift_id === g.id && m2.back === 0 && m2.total === 120, { rc: rc.status, rec, m2 });
    },
    async w() {   // a receipt is not a thank-you: a receipted gift is taken back like any other
      for (const [how, off, line] of [["refunded", g => back(g), GIVEN], ["lost to a dispute", g => dispute(g, "lost"), BANK], ["deleted", g => api("DELETE", `/gifts/${g.id}`, tok)]]) {
        // Two gifts, one step the first opened; the first is thanked, so the step is kept for the second, which has a receipt.
        const d = await person(`Wes Dale ${how}`), g1 = await gift(d, -4), g2 = await gift(d, 0, 80), rc = await api("POST", `/gifts/${g2.id}/receipt`, tok, { send: false });
        await q("UPDATE gifts SET thanked_at=NOW() WHERE id=$1", [g1.id]);
        if (!line) await q("UPDATE receipts SET voided_at=NOW(), void_reason='Made by mistake' WHERE gift_id=$1", [g2.id]);
        const was = await step(d); await off(g2); const r = await see(g2);
        ok(`w a gift with a receipt, ${how}: the step kept for it closes${line ? ", and the timeline says so" : ""}`, rc.status === 201 && was && was.opening_gift_id === g1.id && r.gone && !r.step && !r.tasks.length && (!line || quiet(r, line)), { rc: rc.status, was: was && was.next_step_label, r });
      }
    },
    async t() {   // it fails before anything is saved: asked for again
      const g = await gift(await person("Tia Frost")), key = `gift:${g.id}`;
      const [a] = await whileHeld(g, async at => {
        let done = false; const x = dispute(g, "lost").finally(() => { done = true; }); await at(1);
        while (!done) { await q(`SELECT pg_cancel_backend(pid) FROM pg_locks WHERE ${WAITS}`, [key]); await sleep(10); }
        return [x];
      });
      const b = await see(g); await dispute(g, "lost");
      ok("t a lost dispute that fails before it is saved: Stripe is asked to tell it again, and then it is done", a === 500 && !b.gone && b.tasks.length === 1 && quiet(await see(g), BANK), { a, b });
    },
    async u() {   // the person is merged into another while the gift waits to leave
      for (const [how, off] of [["a lost dispute", g => dispute(g, "lost")], ["a delete", g => api("DELETE", `/gifts/${g.id}`, tok).then(x => x.status)]]) {
        const keep = await person(`Una Birch ${how}`), away = await person(`Una Birch Two ${how}`), g1 = await gift(away, -4), g2 = await gift(away, 0, 80);
        let merged; const a = await whileHeld(g1, async at => { const x = off(g1); await at(1); merged = (await api("POST", "/donors/merge", tok, { primaryId: keep, secondaryId: away })).status; return [x]; });
        const m = await money(g1, keep), st = await step(keep), tasks = await open(keep);
        ok(`u merged while ${how} waited: the person kept has $80, and the thank-you is for that gift`, merged === 200 && a[0] === 200 && await gone(g1) && m.total === 80 && st && st.opening_gift_id === g2.id && tasks.length === 1, { merged, a, m, st, tasks });
      }
    },
    async x() {   // the person kept is held, then the gift, as a merge or a refund holds them: a delete never holds them the other way round
      const keep = await person("Xena Moor"), away = await person("Xena Moor Two"), g = await gift(away), { Client } = require("pg");
      const [c1, c2] = [1, 2].map(() => new Client({ connectionString: process.env.DATABASE_URL })); await c1.connect(); await c2.connect();
      const held = async (c, d) => { await c.query("BEGIN"); await c.query("SELECT 1 FROM donors WHERE id=$1 FOR NO KEY UPDATE", [d]); return (await c.query("SELECT pg_backend_pid() p")).rows[0].p; };
      const waitedFor = p => until(async () => (await one("SELECT COUNT(*)::int n FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))", [p])).n > 0);
      try {
        const p1 = await held(c1, away), p2 = await held(c2, keep), del = api("DELETE", `/gifts/${g.id}`, tok), w1 = await waitedFor(p1);
        await c1.query("UPDATE gifts SET donor_id=$2 WHERE id=$1", [g.id, keep]); await c1.query("COMMIT");
        const w2 = await waitedFor(p2), free = await c2.query("SELECT 1 FROM gifts WHERE id=$1 FOR UPDATE NOWAIT", [g.id]).then(() => true, e => e.message); await c2.query("ROLLBACK");
        const a = (await del).status; ok("x a delete that finds its gift merged away holds the new person before the gift", w1 && w2 && free === true && a === 200 && await gone(g), { w1, w2, free, a });
      } finally { await c1.end(); await c2.end(); }
      await require("../../shared/numbers/donorTotals").recomputeStoredTotals((s, p) => q(s, p), ORG, [keep, away]);   // moved by hand above: both totals put right
    },
    async v() {   // $40 goes back while the lost dispute waits: $120 in all, never $160
      const g = await gift(await person("Val Hurst"));
      const a = await whileHeld(g, async at => {
        const x = dispute(g, "lost"); await at(1);
        await q("UPDATE gifts SET amount=80 WHERE id=$1", [g.id]); await q("UPDATE fin_transactions SET amount=80 WHERE gift_id=$1", [g.id]);
        await q("INSERT INTO gift_refund_facts (id,org_id,gift_id,stripe_payment_id,cents,refunded_on,source,created_by,created_by_name) VALUES ($1,$2,$3,$4,4000,$5,'stripe_refund','system:stripe-webhook','Stripe (online)')", [`grf_${g.id}`, ORG, g.id, g.pi, dayOffset(0)]);
        return [x];
      });
      const m = await money(g, g.d); ok("v $40 refunded while the lost dispute waited: $120 back in all", a[0] === 200 && await gone(g) && m.back === 120 && m.total === 0, { a, m });
    },
    async o() {   // Home and the profile's own answers
      const g = await gift(await person("Oda Quill")), has = async () => [JSON.stringify((await api("GET", "/threads?scope=all", tok)).body || {}), JSON.stringify((await api("GET", `/donors/${g.d}/tasks`, tok)).body || {})].map(t => /Send thank-you note/.test(t) && t.includes(g.d));
      const was = await has(); await back(g); const now = await has();
      ok("o the list of next steps and the person's tasks ask before, and don't after", was.every(Boolean) && !now.some(Boolean), { was, now });
    },
  };
  const only = process.env.FIX309;
  for (const [k, run] of Object.entries(cases)) if (!only || only.split(",").includes(k)) await run().catch(e => ok(`${k}: ran to the end`, false, String(e.stack).split("\n").slice(0, 4)));
  await q("UPDATE orgs SET archived_at=NOW() WHERE id=$1", [ORG]).catch(() => {});
}
module.exports = { fix309 };
